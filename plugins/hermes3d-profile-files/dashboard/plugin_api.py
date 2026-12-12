"""Constrain all operations to the named native profile and selected files."""

import errno
import os
import stat
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from hermes_cli.profiles import get_profile_dir, profile_exists, validate_profile_name
from hermes_cli.web_server import _require_token
from pydantic import BaseModel, StrictStr

router = APIRouter()
FILES = {
    "AGENTS.md": (None, "AGENTS.md"),
    "SOUL.md": (None, "SOUL.md"),
    "IDENTITY.md": (None, "IDENTITY.md"),
    "TOOLS.md": (None, "TOOLS.md"),
    "HEARTBEAT.md": (None, "HEARTBEAT.md"),
    "USER.md": ("memories", "USER.md"),
    "MEMORY.md": ("memories", "MEMORY.md"),
}
MAX_BYTES = 256 * 1024
SUPPORTED = (os.name == "posix" and hasattr(os, "O_NOFOLLOW") and
             hasattr(os, "O_DIRECTORY") and os.open in os.supports_dir_fd)


class WriteFile(BaseModel):
    content: StrictStr


def require_profile(name, request):
    _require_token(request)
    if not SUPPORTED:
        raise HTTPException(501, "Confined profile file access requires POSIX directory descriptors")
    if getattr(request.state, "hosted_http_authenticated", False):
        raise HTTPException(403, "This extension requires in-process Hermes plugin hosting")
    if "profile" in request.query_params:
        raise HTTPException(400, "Use the route's named profile only")
    try:
        validate_profile_name(name)
    except ValueError:
        raise HTTPException(400, "Invalid Hermes profile name") from None
    if not profile_exists(name):
        raise HTTPException(404, "Unknown Hermes profile")
    home = Path(os.path.abspath(get_profile_dir(name)))
    principal = getattr(request.state, "native_http_principal", None)
    if principal and home != Path(principal.get("profile_id", "")):
        raise HTTPException(403, "This credential cannot access the selected profile")
    if home == Path(home.anchor) or home.resolve(strict=True) != home:
        raise HTTPException(403, "Hermes profile directory is not a direct path")
    return home


@contextmanager
def open_parent(home, subdirectory=None, create=False):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    descriptor = os.open(home.anchor, flags)
    try:
        for path_part in home.parts[1:]:
            child = os.open(path_part, flags, dir_fd=descriptor)
            os.close(descriptor)
            descriptor = child
        if subdirectory:
            if create:
                try:
                    os.mkdir(subdirectory, 0o700, dir_fd=descriptor)
                    os.fsync(descriptor)
                except FileExistsError:
                    pass
            child = os.open(subdirectory, flags, dir_fd=descriptor)
            os.close(descriptor)
            descriptor = child
        yield descriptor
    finally:
        os.close(descriptor)


def read_file(descriptor, name):
    with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=descriptor), "rb") as handle:
        meta = os.fstat(handle.fileno())
        if not stat.S_ISREG(meta.st_mode) or meta.st_nlink != 1:
            raise HTTPException(403, "Hermes profile file must be a regular, unlinked file")
        if meta.st_size > MAX_BYTES:
            raise HTTPException(413, "Hermes profile file exceeds the editor size limit")
        data = handle.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Hermes profile file exceeds the editor size limit")
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(415, "Hermes profile file must contain valid UTF-8") from None


def write_file(descriptor, name, data):
    try:
        prior = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
        if not stat.S_ISREG(prior.st_mode) or prior.st_nlink != 1:
            raise HTTPException(403, "Hermes profile file must be a regular, unlinked file")
    except FileNotFoundError:
        pass
    temporary = f".hermes3d-{uuid4().hex}.tmp"
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
    with os.fdopen(os.open(temporary, flags, 0o600, dir_fd=descriptor), "wb") as handle:
        try:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
            os.replace(temporary, name, src_dir_fd=descriptor, dst_dir_fd=descriptor)
        finally:
            try:
                os.unlink(temporary, dir_fd=descriptor)
            except FileNotFoundError:
                pass
    os.fsync(descriptor)


def file_route(profile, name, request, write=None):
    home = require_profile(profile, request)
    if name not in FILES:
        raise HTTPException(400, "Unsupported Hermes profile filename")
    subdirectory, leaf = FILES[name]
    data = None
    if write is not None:
        try:
            data = write.encode("utf-8")
        except UnicodeEncodeError:
            raise HTTPException(415, "Hermes profile file must contain valid UTF-8") from None
        if len(data) > MAX_BYTES:
            raise HTTPException(413, "Hermes profile file exceeds the editor size limit")
    result = {"name": name, "path": str(home.joinpath(*(part for part in (subdirectory, leaf) if part)))}
    try:
        with open_parent(home, subdirectory, create=write is not None) as descriptor:
            if data is not None:
                write_file(descriptor, leaf, data)
            content = read_file(descriptor, leaf)
            if write is not None and content != write:
                raise HTTPException(409, "Hermes profile file changed during save")
            return {**result, "missing": False, "content": content}
    except FileNotFoundError:
        if write is None:
            return {**result, "missing": True, "content": ""}
        raise HTTPException(409, "Hermes profile file disappeared during save") from None
    except OSError as error:
        if error.errno in (errno.ENOTDIR, errno.ELOOP, errno.EACCES, errno.EPERM):
            raise HTTPException(403, "Hermes profile path is inaccessible or contains a link") from None
        raise HTTPException(500, "Hermes could not access the profile file") from None


@router.get("/v1/profile/{profile_name}/capabilities")
def capabilities(profile_name: str, request: Request):
    home = require_profile(profile_name, request)
    return {"version": 1, "profile": profile_name, "workspace": str(home), "files": list(FILES)}


@router.get("/v1/profile/{profile_name}/files/{name}")
def get_file(profile_name: str, name: str, request: Request):
    return file_route(profile_name, name, request)


@router.put("/v1/profile/{profile_name}/files/{name}")
def put_file(profile_name: str, name: str, body: WriteFile, request: Request):
    return file_route(profile_name, name, request, body.content)
