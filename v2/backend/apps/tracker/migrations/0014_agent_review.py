from django.db import migrations, models
from django.db.migrations.exceptions import IrreversibleError


def protect_reviews(apps, schema_editor):
    proposals = apps.get_model("tracker", "AgentProposal").objects.using(schema_editor.connection.alias)
    if proposals.filter(review__isnull=False).exists():
        raise IrreversibleError("已保存建议采纳明细，不能回退并丢失原稿与实际记录的对应关系。")
    for actions in proposals.values_list("actions", flat=True).iterator():
        if any(action["kind"] == "task_update" for action in actions):
            raise IrreversibleError("已存在待办调整建议，旧版本无法处理。")


class Migration(migrations.Migration):
    dependencies = [("tracker", "0013_agent_proposal")]
    operations = [
        migrations.AddField(
            model_name="agentproposal",
            name="review",
            field=models.JSONField(blank=True, null=True),
        ),
        migrations.RunPython(migrations.RunPython.noop, reverse_code=protect_reviews),
    ]
