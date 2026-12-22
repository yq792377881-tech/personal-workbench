from django.urls import path

from . import views

urlpatterns = [
    path("matters/", views.MatterListCreateView.as_view()),
    path("matters/<int:pk>/", views.MatterDetailView.as_view()),
    path("matters/<int:pk>/timeline/", views.MatterTimelineView.as_view()),
    path("tasks/", views.TaskListCreateView.as_view()),
    path("tasks/<int:pk>/", views.TaskDetailView.as_view()),
    path("logs/", views.LogListCreateView.as_view()),
    path("logs/<int:pk>/", views.LogDetailView.as_view()),
    path("today/", views.TodayView.as_view()),
    path("search/", views.SearchView.as_view()),
    path("meta/", views.MetaView.as_view()),
    path("reports/", views.ReportListView.as_view()),
    path("reports/<int:year>/<int:week>/", views.ReportDetailView.as_view()),
    path("reports/<int:year>/<int:week>/generate/", views.ReportGenerateView.as_view()),
]
