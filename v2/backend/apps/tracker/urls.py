from django.urls import path

from . import activity, agent_proposals, collaboration, views
from .brief import brief
from .checkpoints import TaskCheckpointView
from .dependencies import dependencies
from .digest import digest
from .trace import trace
from .triage import triage
from .projects import projects
from .quick_edit import quick_edit
from .recycle import recycle_list, restore
from .worklines import worklines

urlpatterns = [
    path("agent/proposals/", agent_proposals.proposals),
    path("agent/proposals/<int:pk>/", agent_proposals.proposal),
    path("triage/", triage),
    path("digest/", digest),
    path("tasks/<int:pk>/trace/", trace),
    path("projects/", projects),
    path("projects/<int:pk>/", projects),
    path("collaboration/", collaboration.collaboration),
    path("collaboration/parties/", collaboration.parties),
    path("collaboration/parties/<int:pk>/", collaboration.parties),
    path("collaboration/party-groups/", collaboration.party_groups),
    path("collaboration/party-groups/<int:pk>/", collaboration.party_groups),
    path("collaboration/groups/", collaboration.groups),
    path("collaboration/groups/<int:pk>/", collaboration.groups),
    path("collaboration/deliveries/<int:pk>/", collaboration.delivery),
    path("collaboration/dispatch/", collaboration.dispatch_many),
    path("reminders/", activity.reminders),
    path("tasks/<int:pk>/reminder/", activity.reminder),
    path("tasks/<int:pk>/outcome/", activity.outcome),
    path("recycle/", recycle_list),
    path("recycle/<int:pk>/restore/", restore),
    path("matters/", views.MatterListCreateView.as_view()),
    path("matters/<int:pk>/", views.MatterDetailView.as_view()),
    path("matters/<int:pk>/timeline/", views.MatterTimelineView.as_view()),
    path("tasks/", views.TaskListCreateView.as_view()),
    path("tasks/quick-edit/", quick_edit),
    path("tasks/<int:pk>/dependencies/", dependencies),
    path("tasks/<int:pk>/evidence/", views.TaskEvidenceView.as_view()),
    path("tasks/<int:pk>/checkpoint/", TaskCheckpointView.as_view()),
    path("tasks/<int:pk>/", views.TaskDetailView.as_view()),
    path("logs/", views.LogListCreateView.as_view()),
    path("logs/<int:pk>/", views.LogDetailView.as_view()),
    path("today/", views.TodayView.as_view()),
    path("brief/", brief),
    path("worklines/", worklines),
    path("search/", views.SearchView.as_view()),
    path("meta/", views.MetaView.as_view()),
    path("reports/", views.ReportListView.as_view()),
    path("reports/<int:year>/<int:week>/", views.ReportDetailView.as_view()),
    path("reports/<int:year>/<int:week>/generate/", views.ReportGenerateView.as_view()),
]
