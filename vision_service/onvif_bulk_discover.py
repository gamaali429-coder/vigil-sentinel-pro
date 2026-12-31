# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
ONVIF WS-Discovery Multicast + Async RFC-1918 Subnet Scanner + VMS 100-Channel Generator
+ Optional Bulk USB ADB Android Phone Detector (100% Free & Open-Source)
"""

from __future__ import annotations

import asyncio
import ipaddress
import re
import shutil
import socket
import subprocess
import uuid
from typing import Any

WS_DISCOVERY_ADDR = "239.255.255.250"
WS_DISCOVERY_PORT = 3702

DEFAULT_SCAN_PORTS = (554, 80, 8000, 8080, 8899, 4747)

VMS_TEMPLATES: dict[str, tuple[str, str]] = {
    "hikvision": (
        "rtsp://{auth}{host}:{port}/Streaming/Channels/{ch}01",
        "rtsp://{auth}{host}:{port}/Streaming/Channels/{ch}02",
    ),
    "dahua": (
        "rtsp://{auth}{host}:{port}/cam/realmonitor?channel={ch}&subtype=0",
        "rtsp://{auth}{host}:{port}/cam/realmonitor?channel={ch}&subtype=1",
    ),
    "uniview": (
        "rtsp://{auth}{host}:{port}/unicast/c{ch}/s0/live",
        "rtsp://{auth}{host}:{port}/unicast/c{ch}/s1/live",
    ),
    "reolink": (
        "rtsp://{auth}{host}:{port}/h264Preview_{ch:02d}_main",
        "rtsp://{auth}{host}:{port}/h264Preview_{ch:02d}_sub",
    ),
    "axis": (
        "rtsp://{auth}{host}:{port}/axis-media/media.amp?camera={ch}",
        "rtsp://{auth}{host}:{port}/axis-media/media.amp?camera={ch}&resolution=640x360",
    ),
    "blueiris": (
        "rtsp://{auth}{host}:{port}/cam{ch}",
        "rtsp://{auth}{host}:{port}/cam{ch}_sub",
    ),
    "shinobi": (
        "rtsp://{auth}{host}:{port}/stream_{ch}",
        "rtsp://{auth}{host}:{port}/stream_{ch}_sub",
    ),
    "frigate": (
        "rtsp://{auth}{host}:{port}/cam_{ch}",
        "rtsp://{auth}{host}:{port}/cam_{ch}_sub",
    ),
    "generic_rtsp": (
        "rtsp://{auth}{host}:{port}/stream{ch}",
        "rtsp://{auth}{host}:{port}/stream{ch}_sub",
    ),
}


def _infer_vendor(text: str) -> str:
    low = text.lower()
    if "hikvision" in low:
        return "Hikvision"
    if "dahua" in low:
        return "Dahua"
    if "axis" in low:
        return "Axis"
    if "reolink" in low:
        return "Reolink"
    if "uniview" in low or "unv" in low:
        return "Uniview"
    if "hanwha" in low or "samsung" in low:
        return "Hanwha/Samsung"
    return "ONVIF Camera"


def ws_discovery_multicast(timeout_sec: float = 1.6) -> list[dict[str, Any]]:
    """Broadcasts ONVIF WS-Discovery Probe to UDP 239.255.255.250:3702."""
    msg_id = str(uuid.uuid4())
    probe = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" '
        'xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" '
        'xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" '
        'xmlns:dn="http://www.onvif.org/ver10/network/wsdl">'
        "<e:Header>"
        f"<w:MessageID>uuid:{msg_id}</w:MessageID>"
        "<w:To e:mustUnderstand=\"true\">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To>"
        "<w:Action a:mustUnderstand=\"true\">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action>"
        "</e:Header>"
        "<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body>"
        "</e:Envelope>"
    ).encode("utf-8")

    found: dict[str, dict[str, Any]] = {}
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    try:
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 2)
        sock.settimeout(0.35)
        try:
            sock.sendto(probe, (WS_DISCOVERY_ADDR, WS_DISCOVERY_PORT))
        except OSError:
            return []

        deadline = asyncio.get_event_loop().time() + max(0.5, min(4.0, timeout_sec)) if False else None
        import time

        end_at = time.time() + max(0.5, min(4.0, timeout_sec))
        _ = deadline
        while time.time() < end_at:
            try:
                data, addr = sock.recvfrom(65535)
            except (socket.timeout, OSError):
                continue
            ip = addr[0]
            xml_text = data.decode("utf-8", errors="ignore")
            xaddr_match = re.search(r"<[^:>]*:?XAddrs>(.*?)</[^:>]*:?XAddrs>", xml_text, re.DOTALL | re.IGNORECASE)
            xaddr = xaddr_match.group(1).strip().split()[0] if xaddr_match else f"http://{ip}:80/onvif/device_service"
            vendor = _infer_vendor(xml_text)
            if ip not in found:
                found[ip] = {
                    "ip": ip,
                    "vendor": vendor,
                    "protocol": "onvif",
                    "port": 554,
                    "xaddr": xaddr,
                    "suggested_url": f"rtsp://{ip}:554/onvif1",
                    "sub_stream_url": f"rtsp://{ip}:554/onvif2",
                    "source_kind": "ip_cctv",
                    "discovery": "ws_discovery_multicast",
                }
    finally:
        sock.close()
    return list(found.values())


def _is_safe_private_cidr(cidr: str) -> ipaddress.IPv4Network | None:
    try:
        net = ipaddress.ip_network(cidr.strip(), strict=False)
    except ValueError:
        return None
    if not isinstance(net, ipaddress.IPv4Network):
        return None
    if not net.is_private or net.is_loopback or net.is_link_local or net.is_multicast:
        return None
    # Restrict maximum subnet size to /24 (254 hosts)
    if net.prefixlen < 24:
        return None
    return net


async def _probe_port(ip: str, port: int, timeout: float, sem: asyncio.Semaphore) -> dict[str, Any] | None:
    async with sem:
        try:
            conn = asyncio.open_connection(ip, port)
            _, writer = await asyncio.wait_for(conn, timeout=timeout)
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass
            if port == 8080:
                url = f"http://{ip}:8080/video"
                kind = "phone_link"
                vendor = "Android IP Webcam"
            elif port == 4747:
                url = f"http://{ip}:4747/video"
                kind = "phone_link"
                vendor = "DroidCam Wi-Fi"
            elif port == 8899:
                url = f"rtsp://{ip}:554/onvif1"
                kind = "ip_cctv"
                vendor = "ONVIF Device"
            elif port == 8000:
                url = f"rtsp://{ip}:554/Streaming/Channels/101"
                kind = "vms_nvr"
                vendor = "Hikvision / NVR"
            elif port == 554:
                url = f"rtsp://{ip}:554/stream1"
                kind = "ip_cctv"
                vendor = "RTSP IP Camera"
            else:
                url = f"http://{ip}:{port}/video"
                kind = "ip_cctv"
                vendor = "HTTP Camera"
            return {
                "ip": ip,
                "port": port,
                "vendor": vendor,
                "protocol": "rtsp" if url.startswith("rtsp://") else "mjpeg",
                "suggested_url": url,
                "sub_stream_url": url.replace("101", "102") if "101" in url else "",
                "source_kind": kind,
                "discovery": "cidr_netscan",
            }
        except Exception:
            return None


async def cidr_subnet_netscan(
    cidr: str,
    ports: tuple[int, ...] = DEFAULT_SCAN_PORTS,
    timeout: float = 0.25,
) -> list[dict[str, Any]]:
    """Bounded async TCP port scanner strictly limited to private RFC-1918 /24-/30 subnets."""
    net = _is_safe_private_cidr(cidr)
    if net is None:
        return []
    sem = asyncio.Semaphore(64)
    tasks = []
    for host in net.hosts():
        ip_str = str(host)
        for p in ports:
            tasks.append(_probe_port(ip_str, p, timeout, sem))
    raw = await asyncio.gather(*tasks, return_exceptions=False)
    by_ip: dict[str, dict[str, Any]] = {}
    for item in raw:
        if not item:
            continue
        ip = item["ip"]
        # Prefer RTSP/554 or IP Webcam/8080/4747 over generic HTTP/80
        prev = by_ip.get(ip)
        if not prev or (prev["port"] == 80 and item["port"] != 80):
            by_ip[ip] = item
    return list(by_ip.values())


def generate_vms_channels(
    host: str,
    port: int = 554,
    username: str = "",
    password: str = "",
    vendor: str = "hikvision",
    start_channel: int = 1,
    end_channel: int = 16,
) -> list[dict[str, Any]]:
    """Generates up to 100 main+sub-stream RTSP channel definitions for NVR/VMS."""
    s = max(1, int(start_channel))
    e = min(s + 99, max(s, int(end_channel)))
    main_tpl, sub_tpl = VMS_TEMPLATES.get(vendor.lower(), VMS_TEMPLATES["generic_rtsp"])
    auth = f"{username}:{password}@" if username else ""
    out: list[dict[str, Any]] = []
    for ch in range(s, e + 1):
        out.append(
            {
                "channel": ch,
                "name": f"{vendor.upper()} Ch-{ch:02d}",
                "url": main_tpl.format(auth=auth, host=host, port=port, ch=ch),
                "sub_stream_url": sub_tpl.format(auth=auth, host=host, port=port, ch=ch),
                "source_kind": "vms_nvr",
            }
        )
    return out


def discover_adb_usb_phones() -> dict[str, Any]:
    """Optional USB-attached Android phone discovery via ADB (scrcpy/rack workflows)."""
    adb = shutil.which("adb")
    if not adb:
        return {"adb_available": False, "devices": []}
    try:
        proc = subprocess.run(
            [adb, "devices", "-l"],
            capture_output=True,
            text=True,
            timeout=2.5,
            check=False,
        )
        devices: list[dict[str, str]] = []
        for line in (proc.stdout or "").splitlines()[1:]:
            ln = line.strip()
            if not ln or "\t" not in ln and " " not in ln:
                continue
            parts = ln.split()
            if len(parts) >= 2 and parts[1] == "device":
                serial = parts[0]
                model_m = re.search(r"model:(\S+)", ln)
                devices.append(
                    {
                        "serial": serial,
                        "model": model_m.group(1) if model_m else "Android Phone",
                        "state": "ONLINE",
                    }
                )
        return {"adb_available": True, "devices": devices}
    except Exception:
        return {"adb_available": True, "devices": []}
