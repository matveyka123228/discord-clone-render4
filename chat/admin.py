from django.contrib import admin

from .models import Channel, Message, Server, VoiceParticipant

admin.site.register(Server)
admin.site.register(Channel)
admin.site.register(Message)
admin.site.register(VoiceParticipant)
