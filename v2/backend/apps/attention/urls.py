from django.urls import path

from . import inbox, meetings, signals, views

urlpatterns = [
    path("meetings/", meetings.meetings),
    path("meetings/<int:pk>/", meetings.meetings),
    path("meetings/<int:pk>/check/", meetings.check_minutes),
    path("summary/", views.summary),
    path("inbox/", inbox.inbox),
    path("signals/", signals.signals),
    path("clues/<int:pk>/", inbox.resolve),
    path("items/", views.items),
    path("items/<int:pk>/", views.update_item),
]
