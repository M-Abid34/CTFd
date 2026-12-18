import os
from xml.etree import ElementTree as ET

from flask import abort, current_app, request, send_file

from CTFd.utils.decorators import authed_only
from CTFd.utils.user import get_current_team, get_current_user, is_admin

ALLOWED = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/svg+xml": "svg",
}
SUFFIXES = {
    "png": "png",
    "jpg": "jpg",
    "jpeg": "jpg",
    "webp": "webp",
    "svg": "svg",
}
MAX_BYTES = 2 * 1024 * 1024
BANNED_SVG = {
    "script",
    "foreignobject",
    "iframe",
    "embed",
    "object",
    "audio",
    "video",
    "link",
    "meta",
    "handler",
    "set",
    "animate",
    "animatetransform",
    "use",
}


def _folder():
    path = os.path.join(current_app.config["UPLOAD_FOLDER"], "team-dps")
    os.makedirs(path, exist_ok=True)
    return path


def _path(team_id):
    folder = _folder()
    for name in os.listdir(folder):
        if name.startswith(f"{team_id}."):
            return os.path.join(folder, name)
    return None


def _local(tag):
    if not isinstance(tag, str):
        return ""
    return tag.rsplit("}", 1)[-1].lower()


def _clean_svg(node):
    for child in list(node):
        if _local(child.tag) in BANNED_SVG or not isinstance(child.tag, str):
            node.remove(child)
        else:
            _clean_svg(child)
    for attr in list(node.attrib):
        name = _local(attr)
        value = str(node.attrib[attr]).strip().lower()
        external = name in {"href", "src"} or attr.endswith("}href")
        if (
            name.startswith("on")
            or "javascript:" in value
            or "data:text/html" in value
            or "expression(" in value
            or (external and not value.startswith("#"))
            or (name == "style" and ("javascript:" in value or "@import" in value or "url(" in value))
        ):
            del node.attrib[attr]


def _svg_bytes(data):
    lowered = data.lower()
    if b"<!doctype" in lowered or b"<!entity" in lowered:
        return None
    ET.register_namespace("", "http://www.w3.org/2000/svg")
    ET.register_namespace("xlink", "http://www.w3.org/1999/xlink")
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        return None
    if _local(root.tag) != "svg":
        return None
    _clean_svg(root)
    return ET.tostring(root, encoding="utf-8")


def load(app):
    try:
        from CTFd.plugins import (
            register_admin_plugin_stylesheet,
            register_plugin_assets_directory,
        )

        register_plugin_assets_directory(app, base_path="/plugins/team_dp/assets/")
        register_admin_plugin_stylesheet("/plugins/team_dp/assets/admin.css")
    except Exception:
        pass

    @app.route("/teams/me/dp", methods=["POST"])
    @authed_only
    def upload_team_dp():
        team = get_current_team()
        user = get_current_user()
        if team is None:
            abort(400)
        if team.captain_id != user.id and not is_admin():
            abort(403)
        upload = request.files.get("dp")
        if upload is None or not upload.filename:
            abort(400)
        ext = ALLOWED.get(upload.mimetype)
        if ext is None and "." in upload.filename:
            ext = SUFFIXES.get(upload.filename.rsplit(".", 1)[-1].lower())
        if ext is None:
            abort(400)
        data = upload.read(MAX_BYTES + 1)
        if not data or len(data) > MAX_BYTES:
            abort(400)
        if ext == "svg":
            data = _svg_bytes(data)
            if not data:
                abort(400)
        old = _path(team.id)
        if old:
            os.remove(old)
        dest = os.path.join(_folder(), f"{team.id}.{ext}")
        with open(dest, "wb") as handle:
            handle.write(data)
        return {"success": True}

    @app.route("/teams/<int:team_id>/dp", methods=["GET"])
    def team_dp(team_id):
        path = _path(team_id)
        if not path:
            abort(404)
        if path.endswith(".svg"):
            response = send_file(path, mimetype="image/svg+xml")
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; style-src 'unsafe-inline'; sandbox"
            )
            response.headers["X-Content-Type-Options"] = "nosniff"
            return response
        response = send_file(path)
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

