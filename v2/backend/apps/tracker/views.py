from django.db import OperationalError
from django.db.models import Prefetch
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.attention.models import Clue, Meeting

from .find_related import related
from .models import Matter, Task, WeeklyReport, WorkLog
from .recycle import trash
from .serializers import LogSerializer, MatterSerializer, TaskSerializer
from .services import (
    MissingReportRevision,
    StaleReport,
    TaskConflict,
    create_matter,
    create_task,
    generate_report,
    get_report,
    iso_datetime,
    iso_week_bounds,
    meta,
    ordered_matters,
    ordered_tasks,
    report_json,
    save_report,
    search_all,
    timeline_entries,
    today_payload,
    update_matter,
    update_task,
    week_bounds,
)

ACTIVE_STATUSES = (Matter.Status.ACTIVE, Matter.Status.WAITING)


def open_tasks(queryset):
    return queryset.exclude(status=Task.Status.DONE)


def this_week(queryset):
    monday, sunday = week_bounds(timezone.localdate())
    return open_tasks(queryset).filter(due_date__range=(monday, sunday))


STATUS_FILTERS = {
    "active": lambda queryset: queryset.filter(status__in=ACTIVE_STATUSES),
    "not_started": lambda queryset: queryset.filter(status=Matter.Status.NOT_STARTED),
    "done": lambda queryset: queryset.filter(status=Matter.Status.DONE),
    "parked": lambda queryset: queryset.filter(status=Matter.Status.PARKED),
    "all": lambda queryset: queryset,
}

TASK_FILTERS = {
    "active": open_tasks,
    "overdue": lambda queryset: open_tasks(queryset).filter(due_date__lt=timezone.localdate()),
    "today": lambda queryset: open_tasks(queryset).filter(due_date=timezone.localdate()),
    "week": this_week,
    "done": lambda queryset: queryset.filter(status=Task.Status.DONE),
    "all": lambda queryset: queryset,
}


class MatterListCreateView(APIView):
    def get(self, request):
        requested = request.query_params.get("status", "active")
        apply_filter = STATUS_FILTERS.get(requested, STATUS_FILTERS["active"])
        matters = ordered_matters(apply_filter(Matter.objects.all()))
        return Response({"results": MatterSerializer(matters, many=True).data})

    def post(self, request):
        serializer = MatterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        matter = create_matter(**serializer.validated_data)
        return Response(MatterSerializer(matter).data, status=status.HTTP_201_CREATED)


class MatterDetailView(APIView):
    def get_object(self, pk) -> Matter:
        return Matter.objects.get(pk=pk)

    def get(self, request, pk):
        return Response(MatterSerializer(self.get_object(pk)).data)

    def patch(self, request, pk):
        serializer = MatterSerializer(self.get_object(pk), data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        matter = update_matter(serializer.instance, serializer.validated_data)
        return Response(MatterSerializer(matter).data)

    def delete(self, request, pk):
        return trash(Matter, pk)


class MatterTimelineView(APIView):
    def get(self, request, pk):
        return Response({"results": timeline_entries(Matter.objects.get(pk=pk))})


class TaskListCreateView(APIView):
    def get(self, request):
        requested = request.query_params.get("filter", "active")
        apply_filter = TASK_FILTERS.get(requested, TASK_FILTERS["active"])
        tasks = ordered_tasks(apply_filter(Task.objects.select_related("matter")))
        matter_id = request.query_params.get("matter")
        if matter_id:
            tasks = tasks.filter(matter_id=matter_id)
        return Response({"results": TaskSerializer(tasks, many=True).data})

    def post(self, request):
        serializer = TaskSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        task, created = create_task(**serializer.validated_data)
        return Response(TaskSerializer(task).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class TaskDetailView(APIView):
    def get_object(self, pk) -> Task:
        return get_object_or_404(Task.objects.select_related("matter"), pk=pk)

    def get(self, request, pk):
        return Response(TaskSerializer(self.get_object(pk)).data)

    def patch(self, request, pk):
        current = self.get_object(pk)
        if isinstance(request.data, dict) and "expectedUpdatedAt" in request.data:
            stamp = TaskSerializer().fields["updatedAt"].to_representation(current.updated_at)
            if stamp != request.data["expectedUpdatedAt"]:
                return Response({"detail": "待办已被修改，请刷新后核对。"}, status=409)
        serializer = TaskSerializer(current, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        try:
            task = update_task(serializer.instance, serializer.validated_data)
        except TaskConflict as exc:
            return Response({"detail": str(exc)}, status=409)
        except OperationalError as exc:
            if "locked" not in str(exc).lower():
                raise
            return Response({"detail": "另一项操作正在修改待办，请刷新后重试。"}, status=409)
        return Response(TaskSerializer(task).data)

    def delete(self, request, pk):
        return trash(Task, pk)


class TaskEvidenceView(APIView):
    """按需取出这条待办的原句。整份材料和会议纪要不随待办返回。"""

    def get(self, request, pk):
        task = get_object_or_404(Task.objects.only("id"), pk=pk)
        meetings = Meeting.objects.only("id", "series", "day").order_by("-day", "-id")
        clues = (
            Clue.objects.filter(task=task)
            .select_related("source")
            .only("quote", "line", "handled", "source__name", "source__created", "source__source_date")
            .prefetch_related(Prefetch("source__meeting_set", queryset=meetings, to_attr="events"))
            .order_by("-source__created", "-source_id", "line", "id")
        )

        def describe(meeting):
            return {"id": meeting.pk, "series": meeting.series, "day": meeting.day}

        return Response({
            "taskId": pk,
            "clues": [{
                "id": c.pk,
                "sourceId": c.source_id,
                "source": c.source.name,
                "sourceDate": c.source.source_date,
                "line": c.line,
                "quote": c.quote,
                "importedAt": iso_datetime(c.source.created),
                "linkedAt": iso_datetime(c.handled),
                "meetings": [describe(m) for m in c.source.events],
            } for c in clues],
            "meetings": [describe(m) for m in meetings.filter(tasks=task)],
        })


class LogListCreateView(APIView):
    def get(self, request):
        params = request.query_params
        logs = WorkLog.objects.select_related("matter").order_by("-date", "-created_at", "-id")
        if params.get("start"):
            logs = logs.filter(date__gte=params["start"])
        if params.get("end"):
            logs = logs.filter(date__lte=params["end"])
        if params.get("matter") == "unassigned":
            logs = logs.filter(matter__isnull=True)
        elif params.get("matter"):
            logs = logs.filter(matter_id=params["matter"])
        if params.get("q", "").strip():
            logs = logs.filter(content__icontains=params["q"].strip())
        return Response({"results": LogSerializer(logs, many=True).data})

    def post(self, request):
        serializer = LogSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        log = serializer.save()
        return Response(LogSerializer(log).data, status=status.HTTP_201_CREATED)


class LogDetailView(APIView):
    def get_object(self, pk) -> WorkLog:
        return WorkLog.objects.select_related("matter").get(pk=pk)

    def get(self, request, pk):
        return Response(LogSerializer(self.get_object(pk)).data)

    def patch(self, request, pk):
        serializer = LogSerializer(self.get_object(pk), data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        log = serializer.save()
        return Response(LogSerializer(log).data)

    def delete(self, request, pk):
        return trash(WorkLog, pk)


class TodayView(APIView):
    def get(self, request):
        payload = today_payload()
        return Response({
            "date": payload["date"],
            "stats": payload["stats"],
            "tasks": {name: TaskSerializer(tasks, many=True).data for name, tasks in payload["tasks"].items()},
            "matters": MatterSerializer(payload["matters"], many=True).data,
        })


class SearchView(APIView):
    def get(self, request):
        results = search_all(request.query_params.get("q", ""))
        return Response({
            **({"related": related(request.query_params.get("q", ""))} if request.query_params.get("related") == "1" else {}),
            "matters": MatterSerializer(results["matters"], many=True).data,
            "tasks": TaskSerializer(results["tasks"], many=True).data,
            "logs": LogSerializer(results["logs"], many=True).data,
        })


class MetaView(APIView):
    def get(self, request):
        return Response(meta())


INVALID_WEEK = {"detail": "周次不合法。"}
STALE_REPORT = {"code": "stale-report", "detail": "这一周的周报刚被别处改过，请重新读取后再保存。"}


def valid_week(year: int, week: int) -> bool:
    if not (2000 <= year <= 2100 and 1 <= week <= 53):
        return False
    try:
        iso_week_bounds(year, week)
    except ValueError:
        return False
    return True


class ReportListView(APIView):
    def get(self, request):
        reports = WeeklyReport.objects.order_by("-year", "-week")
        return Response(
            {
                "results": [
                    {
                        "year": report.year,
                        "week": report.week,
                        "title": report.title,
                        "revision": report.revision,
                        "updatedAt": iso_datetime(report.updated_at),
                    }
                    for report in reports
                ]
            }
        )


class ReportDetailView(APIView):
    def get(self, request, year, week):
        if not valid_week(year, week):
            return Response(INVALID_WEEK, status=status.HTTP_400_BAD_REQUEST)
        return Response(get_report(year, week))

    def put(self, request, year, week):
        if not valid_week(year, week):
            return Response(INVALID_WEEK, status=status.HTTP_400_BAD_REQUEST)
        revision = request.data.get("revision")
        if type(revision) is not int or revision < 0:
            return Response({"detail": "缺少或无效的版本号。"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            report = save_report(
                year,
                week,
                title=request.data.get("title"),
                sections=request.data.get("sections"),
                revision=revision,
            )
        except StaleReport:
            return Response(STALE_REPORT, status=status.HTTP_409_CONFLICT)
        return Response(report_json(report))


class ReportGenerateView(APIView):
    def post(self, request, year, week):
        if not valid_week(year, week):
            return Response(INVALID_WEEK, status=status.HTTP_400_BAD_REQUEST)
        revision = request.data.get("revision")
        if "revision" in request.data and (type(revision) is not int or revision < 0):
            return Response({"detail": "版本号不合法。"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            report = generate_report(year, week, revision=revision)
        except MissingReportRevision:
            return Response({"detail": "重新生成已有周报需要版本号。"}, status=status.HTTP_400_BAD_REQUEST)
        except StaleReport:
            return Response(STALE_REPORT, status=status.HTTP_409_CONFLICT)
        return Response(report_json(report))
