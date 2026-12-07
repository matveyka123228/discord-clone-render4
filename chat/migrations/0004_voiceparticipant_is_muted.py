from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0003_create_admin"),
    ]

    operations = [
        migrations.AddField(
            model_name="voiceparticipant",
            name="is_muted",
            field=models.BooleanField(default=False),
        ),
    ]
