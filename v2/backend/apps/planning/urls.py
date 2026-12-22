from django.urls import path

from .goals import add_task, carry_goal, goal_deliveries, goals, update_goal
from .replay import replay
from .templates import generate, templates
from .time_entries import time_entries, time_entry
from .views import PlanningView

urlpatterns = [
    path("", PlanningView.as_view()),
    path("replay/", replay),
    path("time/", time_entries),
    path("time/<int:pk>/", time_entry),
    path("goals/", goals),
    path("goals/<int:pk>/", update_goal),
    path("goals/<int:pk>/carry/", carry_goal),
    path("goals/<int:pk>/tasks/", add_task),
    path("goals/<int:pk>/deliveries/", goal_deliveries),
    path("templates/", templates),
    path("templates/<int:pk>/generate/", generate),
]
