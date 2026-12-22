from django.db import migrations, models
from django.db.migrations.exceptions import IrreversibleError


def protect_links(apps, schema_editor):
    links = apps.get_model("planning", "Goal").deliveries.through
    if links.objects.using(schema_editor.connection.alias).exists():
        raise IrreversibleError("周期目标已关联协作交付，不能直接回退并丢失这些关联。")


class Migration(migrations.Migration):
    dependencies = [
        ("planning", "0004_timeentry"),
        ("tracker", "0015_collaboration"),
    ]

    operations = [
        migrations.AddField(
            model_name="goal",
            name="deliveries",
            field=models.ManyToManyField(blank=True, related_name="goals", to="tracker.delivery"),
        ),
        migrations.RunPython(migrations.RunPython.noop, reverse_code=protect_links),
    ]
