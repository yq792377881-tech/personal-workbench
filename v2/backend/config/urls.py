from django.urls import include, path, re_path

from apps.tracker import backups
from . import views

urlpatterns = [
    path("api/backups/", backups.index),
    path("api/backups/verify/", backups.verify),
    path("api/", include("apps.journal.urls")),
    path("api/attention/", include("apps.attention.urls")),
    path("api/advisor/", include("apps.advisor.views")),
    path("api/", include("apps.tracker.urls")),
    path("api/planning/", include("apps.planning.urls")),
    re_path(r"^(?!api/).*$", views.spa_index),
]
