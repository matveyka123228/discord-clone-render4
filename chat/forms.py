from django import forms
from django.contrib.auth.forms import UserCreationForm
from django.contrib.auth.models import User
from django.conf import settings
from .models import Channel, Message, Server


class SignUpForm(UserCreationForm):
    class Meta:
        model = User
        fields = ("username",)


class ServerForm(forms.ModelForm):
    class Meta:
        model = Server
        fields = ("name",)


class ChannelForm(forms.ModelForm):
    class Meta:
        model = Channel
        fields = ("name", "kind")


class MessageForm(forms.ModelForm):
    class Meta:
        model = Message
        fields = ("content",)


class JoinForm(forms.Form):
    code = forms.CharField(label="Код приглашения", max_length=16)

class ProfileImagesForm(forms.Form):
    avatar = forms.ImageField(required=False)
    banner = forms.ImageField(required=False)

    ALLOWED = {"JPEG", "PNG", "WEBP", "GIF"}

    def _check(self, name, max_mb):
        f = self.cleaned_data.get(name)
        if not f:
            return f
        if f.size > max_mb * 1024 * 1024:
            raise forms.ValidationError(f"Файл больше {max_mb} МБ.")
        if f.image.format not in self.ALLOWED:
            raise forms.ValidationError("Нужна картинка JPG, PNG, WEBP или GIF.")
        return f

    def clean_avatar(self):
        return self._check("avatar", settings.AVATAR_MAX_MB)

    def clean_banner(self):
        return self._check("banner", settings.BANNER_MAX_MB)

