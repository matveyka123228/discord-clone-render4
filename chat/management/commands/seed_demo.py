"""Создаёт два тестовых аккаунта (уже друзья) и общий сервер с голосовым каналом.

    python manage.py seed_demo
"""
from django.contrib.auth.models import User
from django.core.management.base import BaseCommand

from chat.models import Channel, FriendProfile, Friendship, Server

PASSWORD = "test12345"
USERNAMES = ["alice", "bob"]


class Command(BaseCommand):
    help = "Создать alice и bob (пароль test12345) и общий сервер для проверки звука"

    def handle(self, *args, **options):
        users = []
        for name in USERNAMES:
            user, created = User.objects.get_or_create(username=name)
            if created:
                user.set_password(PASSWORD)
                user.save()
            users.append(user)

        for u in users:
            FriendProfile.objects.get_or_create(user=u)
        first, second = sorted(u.id for u in users)
        Friendship.objects.get_or_create(user1_id=first, user2_id=second)  # alice и bob — друзья

        server, created = Server.objects.get_or_create(name="Test", defaults={"owner": users[0]})
        server.members.add(*users)
        if created:
            server.channels.create(name="general", kind=Channel.TEXT)
        if not server.channels.filter(kind=Channel.VOICE).exists():
            server.channels.create(name="voice", kind=Channel.VOICE)

        self.stdout.write(self.style.SUCCESS(
            f"Готово. Логины: {', '.join(USERNAMES)}; пароль: {PASSWORD}"
        ))
