from django.conf import settings
from django.contrib import admin
from django.contrib.auth import views
from django.urls import include, path, re_path
from django.views.static import serve

urlpatterns = [
    path("admin/", admin.site.urls),
    path("", include("chat.urls")),
    path("admin/", admin.site.urls),
    path("", include("chat.urls")),
]

if settings.DEBUG:  # раздача загруженных картинок (аватары и баннеры) при разработке
    urlpatterns += [
        re_path(r"^media/(?P<path>.*)$", serve, {"document_root": settings.MEDIA_ROOT}),
    ]

