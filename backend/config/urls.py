from django.urls import include, path, re_path

from . import views

urlpatterns = [
    path("api/", include("apps.tracker.urls")),
    re_path(r"^(?!api/).*$", views.spa_index),
]
