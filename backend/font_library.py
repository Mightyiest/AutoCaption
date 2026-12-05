import os
import re
import struct
import hashlib
import shutil
import threading
import xml.etree.ElementTree as ET
from typing import Optional, List, Dict, Any, Tuple
import base64

try:
    import winreg
except ImportError:
    winreg = None

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
FONTS_DIR = os.path.join(BASE_DIR, "storage", "fonts")
os.makedirs(FONTS_DIR, exist_ok=True)

BUILTIN_FONT_MAP = {
    "Montserrat": {
        "ass_default": "Montserrat Black",
        "files": [
            ("600", "normal", "Montserrat-SemiBold.ttf", "Montserrat SemiBold"),
            ("700", "normal", "Montserrat-Bold.ttf", "Montserrat"),
            ("800", "normal", "Montserrat-ExtraBold.ttf", "Montserrat ExtraBold"),
            ("900", "normal", "Montserrat-Black.ttf", "Montserrat Black"),
        ],
        "badge": "BOLD SANS",
        "desc": "Impactful geometric sans with strong readability",
    },
    "Russo One": {
        "ass_default": "Russo One",
        "files": [("400", "normal", "RussoOne-Regular.ttf", "Russo One")],
        "badge": "HEAVY PUNCH",
        "desc": "Heavy geometric weight with ultra-high contrast",
    },
    "Bebas Neue": {
        "ass_default": "Bebas Neue",
        "files": [("400", "normal", "BebasNeue-Regular.ttf", "Bebas Neue")],
        "badge": "CONDENSED",
        "desc": "Tall vertical letterforms that maximize screen area",
    },
    "Outfit": {
        "ass_default": "Outfit",
        "files": [
            ("600", "normal", "Outfit-SemiBold.ttf", "Outfit SemiBold"),
            ("700", "normal", "Outfit-Bold.ttf", "Outfit"),
            ("800", "normal", "Outfit-ExtraBold.ttf", "Outfit ExtraBold"),
        ],
        "badge": "TECH SANS",
        "desc": "Clean rounded neo-grotesque typography",
    },
    "Bangers": {
        "ass_default": "Bangers",
        "files": [("400", "normal", "Bangers-Regular.ttf", "Bangers")],
        "badge": "EXPRESSIVE",
        "desc": "Dynamic hand-drawn comic style",
    },
    "Plus Jakarta Sans": {
        "ass_default": "Plus Jakarta Sans",
        "files": [
            ("600", "normal", "PlusJakartaSans-SemiBold.ttf", "Plus Jakarta Sans SemiBold"),
            ("700", "normal", "PlusJakartaSans-Bold.ttf", "Plus Jakarta Sans"),
            ("800", "normal", "PlusJakartaSans-ExtraBold.ttf", "Plus Jakarta Sans ExtraBold"),
        ],
        "badge": "GEOMETRIC",
        "desc": "Contemporary geometric sans with elegant proportions",
    },
    "Inter": {
        "ass_default": "Inter SemiBold",
        "files": [
            ("400", "normal", "Inter-Regular.ttf", "Inter"),
            ("500", "normal", "Inter-Medium.ttf", "Inter Medium"),
            ("600", "normal", "Inter-SemiBold.ttf", "Inter SemiBold"),
            ("700", "normal", "Inter-Bold.ttf", "Inter"),
            ("800", "normal", "Inter-ExtraBold.ttf", "Inter ExtraBold"),
        ],
        "badge": "CLEAN",
        "desc": "High-legibility interface typography",
    },
    "UnifrakturMaguntia": {
        "ass_default": "UnifrakturMaguntia",
        "files": [
            ("400", "normal", "UnifrakturMaguntia-Regular.ttf", "UnifrakturMaguntia"),
        ],
        "badge": "BLACKLETTER",
        "desc": "Expressive gothic blackletter display typography",
    },
    "Playfair Display": {
        "ass_default": "Playfair Display",
        "files": [
            ("400", "normal", "PlayfairDisplay-Regular.ttf", "Playfair Display"),
            ("400", "italic", "PlayfairDisplay-Italic.ttf", "Playfair Display Italic"),
            ("700", "normal", "PlayfairDisplay-Bold.ttf", "Playfair Display Bold"),
            ("700", "italic", "PlayfairDisplay-BoldItalic.ttf", "Playfair Display Bold Italic"),
        ],
        "badge": "EDITORIAL SERIF",
        "desc": "High-contrast editorial serif with classic italic poise",
    },
    "JetBrains Mono": {
        "ass_default": "JetBrains Mono",
        "files": [
            ("500", "normal", "JetBrainsMono-Medium.ttf", "JetBrains Mono Medium"),
            ("700", "normal", "JetBrainsMono-Bold.ttf", "JetBrains Mono Bold"),
        ],
        "badge": "MONO HUD",
        "desc": "Crisp technical monospace for indices and telemetry",
    },
}

_EXCLUDED_SYSTEM_FAMILIES = {
    "marlett",
    "webdings",
    "wingdings",
    "wingdings 2",
    "wingdings 3",
    "symbol",
    "segoe mdl2 assets",
    "segoe fluent icons",
    "hololens mdl2 assets",
    "bookshelf symbol 7",
    "ms reference specialty",
    "mt extra",
}

_CATALOG_LOCK = threading.Lock()
_CATALOG_CACHE: Optional[Dict[str, Any]] = None
_FACE_INDEX: Dict[str, Dict[str, Any]] = {}


def _standardize_weight(weight_val: int) -> int:
    try:
        w = int(weight_val)
    except Exception:
        w = 400
    w = max(100, min(900, w))
    return int(round(w / 100.0) * 100)


def _parse_fvd(fvd: Optional[str]) -> Tuple[int, str]:
    raw = str(fvd or "n4").strip().lower()
    style = "italic" if raw.startswith(("i", "o")) else "normal"
    digit = 4
    for ch in raw:
        if ch.isdigit():
            digit = int(ch)
            break
    weight = max(100, min(900, digit * 100))
    return weight, style


def _detect_sfnt_ext(magic: bytes) -> str:
    if magic == b"OTTO":
        return ".otf"
    return ".ttf"


def parse_sfnt_metadata(path: str) -> Optional[Dict[str, Any]]:
    """Pure-Python SFNT parser for TrueType (.ttf) and OpenType (.otf) metadata."""
    try:
        with open(path, "rb") as f:
            header = f.read(12)
            if len(header) < 12:
                return None
            magic = header[:4]
            if magic not in (b"\x00\x01\x00\x00", b"OTTO", b"true"):
                return None

            num_tables = struct.unpack(">H", header[4:6])[0]
            if num_tables <= 0 or num_tables > 256:
                return None

            dir_bytes = f.read(num_tables * 16)
            if len(dir_bytes) < num_tables * 16:
                return None

            tables: Dict[bytes, Tuple[int, int]] = {}
            for i in range(num_tables):
                off = i * 16
                tag, _, t_off, t_len = struct.unpack(">4sIII", dir_bytes[off:off + 16])
                tables[tag] = (t_off, t_len)

            weight = 400
            is_italic = False
            is_variable = b"fvar" in tables

            if b"OS/2" in tables:
                o_off, o_len = tables[b"OS/2"]
                f.seek(o_off)
                os2 = f.read(min(o_len, 68))
                if len(os2) >= 6:
                    weight = _standardize_weight(struct.unpack(">H", os2[4:6])[0])
                if len(os2) >= 64:
                    fs_sel = struct.unpack(">H", os2[62:64])[0]
                    is_italic = bool(fs_sel & 1)

            names: Dict[int, str] = {}
            win_en_seen = set()
            if b"name" in tables:
                n_off, n_len = tables[b"name"]
                f.seek(n_off)
                nbuf = f.read(min(n_len, 131072))
                if len(nbuf) >= 6:
                    _, count, str_off = struct.unpack(">HHH", nbuf[:6])
                    for i in range(count):
                        roff = 6 + i * 12
                        if roff + 12 > len(nbuf):
                            break
                        pid, _eid, lid, nid, slen, soff = struct.unpack(">HHHHHH", nbuf[roff:roff + 12])
                        if nid not in (1, 2, 4, 6, 16, 17) or pid not in (3, 1):
                            continue
                        start = str_off + soff
                        end = start + slen
                        if end > len(nbuf):
                            continue
                        raw_str = nbuf[start:end]
                        txt = (
                            raw_str.decode("utf-16-be", errors="ignore")
                            if pid == 3
                            else raw_str.decode("mac_roman", errors="ignore")
                        )
                        txt = txt.replace("\x00", "").strip()
                        if not txt:
                            continue
                        if pid == 3 and lid == 0x0409:
                            names[nid] = txt
                            win_en_seen.add(nid)
                        elif nid not in names or (pid == 3 and nid not in win_en_seen):
                            names[nid] = txt

            ass_family = names.get(1) or names.get(16)
            css_family = names.get(16) or names.get(1)
            if not css_family or not ass_family:
                return None

            subfamily = names.get(17) or names.get(2) or "Regular"
            if not is_italic and any(tok in subfamily.lower() for tok in ("italic", "oblique")):
                is_italic = True

            return {
                "family": css_family,
                "ass_family": ass_family,
                "subfamily": subfamily,
                "full_name": names.get(4) or css_family,
                "postscript": names.get(6) or "",
                "weight": weight,
                "style": "italic" if is_italic else "normal",
                "is_variable": is_variable,
                "ext": _detect_sfnt_ext(magic),
            }
    except (PermissionError, OSError):
        return None
    except Exception:
        return None


def _scan_adobe_cc_faces() -> List[Dict[str, Any]]:
    faces: List[Dict[str, Any]] = []
    appdata = os.environ.get("APPDATA") or os.path.expanduser(r"~\AppData\Roaming")
    cc_dir = os.path.join(appdata, "Adobe", "CoreSync", "plugins", "livetype")
    if not os.path.isdir(cc_dir):
        return faces

    seen_ids = set()
    ent_path = os.path.join(cc_dir, "c", "entitlements.xml")
    if os.path.isfile(ent_path):
        try:
            tree = ET.parse(ent_path)
            root = tree.getroot()
            for node in root.findall(".//font"):
                fid = (node.findtext("id") or "").strip()
                if not fid:
                    continue
                props = node.find("properties")
                if props is None:
                    continue
                if (props.findtext("expiredAt") or "").strip():
                    continue
                family_name = (props.findtext("familyName") or "").strip()
                if not family_name:
                    continue

                font_path = None
                for sub in ("w", "r", "t"):
                    candidate = os.path.join(cc_dir, sub, fid)
                    if os.path.isfile(candidate):
                        font_path = candidate
                        break
                if not font_path:
                    continue

                fvd_weight, fvd_style = _parse_fvd(props.findtext("fvd"))
                is_var_xml = (props.findtext("isVariable") or "").strip().lower() == "true"
                sfnt = parse_sfnt_metadata(font_path)
                if not sfnt:
                    continue

                seen_ids.add(os.path.normcase(os.path.abspath(font_path)))
                face_id = f"cc_{re.sub(r'[^A-Za-z0-9_-]', '_', fid)}"
                variation = (props.findtext("variationName") or sfnt["subfamily"] or "Regular").strip()
                full_name = (props.findtext("fullName") or sfnt["full_name"] or family_name).strip()

                faces.append({
                    "face_id": face_id,
                    "source": "adobe_cc",
                    "family": family_name,
                    "ass_family": sfnt["ass_family"],
                    "subfamily": variation,
                    "full_name": full_name,
                    "weight": str(sfnt["weight"] or fvd_weight),
                    "weight_num": int(sfnt["weight"] or fvd_weight),
                    "style": sfnt["style"] if sfnt["style"] else fvd_style,
                    "is_variable": bool(sfnt["is_variable"] or is_var_xml),
                    "path": font_path,
                    "ext": sfnt["ext"],
                })
        except Exception:
            pass

    # Also scan Adobe CC disk font folders for any valid SFNT files outside entitlements.xml
    for sub in ("w", "r", "t"):
        sub_dir = os.path.join(cc_dir, sub)
        if not os.path.isdir(sub_dir):
            continue
        try:
            entries = os.listdir(sub_dir)
        except OSError:
            continue
        for fn in entries:
            fp = os.path.join(sub_dir, fn)
            norm = os.path.normcase(os.path.abspath(fp))
            if norm in seen_ids or not os.path.isfile(fp):
                continue
            sfnt = parse_sfnt_metadata(fp)
            if not sfnt:
                continue
            seen_ids.add(norm)
            face_id = f"cc_{re.sub(r'[^A-Za-z0-9_-]', '_', fn)}"
            faces.append({
                "face_id": face_id,
                "source": "adobe_cc",
                "family": sfnt["family"],
                "ass_family": sfnt["ass_family"],
                "subfamily": sfnt["subfamily"],
                "full_name": sfnt["full_name"],
                "weight": str(sfnt["weight"]),
                "weight_num": int(sfnt["weight"]),
                "style": sfnt["style"],
                "is_variable": bool(sfnt["is_variable"]),
                "path": fp,
                "ext": sfnt["ext"],
            })

    return faces


def _scan_windows_pc_faces() -> List[Dict[str, Any]]:
    faces: List[Dict[str, Any]] = []
    win_fonts_dir = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts")
    local_appdata = os.environ.get("LOCALAPPDATA") or os.path.expanduser(r"~\AppData\Local")
    user_fonts_dir = os.path.join(local_appdata, "Microsoft", "Windows", "Fonts")

    candidate_paths: List[str] = []
    seen_paths = set()

    def _add_path(p: str) -> None:
        if not p:
            return
        ext = os.path.splitext(p)[1].lower()
        if ext not in (".ttf", ".otf"):
            return
        abs_p = os.path.abspath(p)
        norm = os.path.normcase(abs_p)
        if norm not in seen_paths and os.path.isfile(abs_p):
            seen_paths.add(norm)
            candidate_paths.append(abs_p)

    for folder in (win_fonts_dir, user_fonts_dir):
        if os.path.isdir(folder):
            try:
                for fn in os.listdir(folder):
                    _add_path(os.path.join(folder, fn))
            except OSError:
                pass

    if winreg is not None:
        reg_path = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts"
        for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            try:
                with winreg.OpenKey(hive, reg_path) as key:
                    idx = 0
                    while True:
                        try:
                            _name, val, _ = winreg.EnumValue(key, idx)
                            idx += 1
                            val_str = str(val or "").strip()
                            if not val_str:
                                continue
                            if os.path.isabs(val_str):
                                _add_path(val_str)
                            else:
                                _add_path(os.path.join(win_fonts_dir, val_str))
                                _add_path(os.path.join(user_fonts_dir, val_str))
                        except OSError:
                            break
            except OSError:
                pass

    for fp in candidate_paths:
        sfnt = parse_sfnt_metadata(fp)
        if not sfnt:
            continue
        fam_lower = sfnt["family"].strip().lower()
        if fam_lower in _EXCLUDED_SYSTEM_FAMILIES:
            continue
        digest = hashlib.sha1(os.path.normcase(fp).encode("utf-8")).hexdigest()[:12]
        face_id = f"pc_{digest}"
        faces.append({
            "face_id": face_id,
            "source": "pc_system",
            "family": sfnt["family"],
            "ass_family": sfnt["ass_family"],
            "subfamily": sfnt["subfamily"],
            "full_name": sfnt["full_name"],
            "weight": str(sfnt["weight"]),
            "weight_num": int(sfnt["weight"]),
            "style": sfnt["style"],
            "is_variable": bool(sfnt["is_variable"]),
            "path": fp,
            "ext": sfnt["ext"],
        })

    return faces


def _build_catalog() -> Tuple[Dict[str, Any], Dict[str, Dict[str, Any]]]:
    face_index: Dict[str, Dict[str, Any]] = {}
    families_map: Dict[str, Dict[str, Any]] = {}

    # 1. Seed Built-in Studio Fonts
    for fam_name, meta in BUILTIN_FONT_MAP.items():
        faces_list = []
        weights = set()
        for weight_str, style_str, fname, ass_name in meta["files"]:
            fpath = os.path.join(FONTS_DIR, fname)
            fid_suffix = f"{weight_str}_{style_str}" if style_str != "normal" else weight_str
            fid = f"builtin_{re.sub(r'[^A-Za-z0-9_-]', '_', fam_name)}_{fid_suffix}"
            if os.path.isfile(fpath):
                rec = {
                    "face_id": fid,
                    "source": "builtin",
                    "family": fam_name,
                    "ass_family": ass_name,
                    "subfamily": weight_str,
                    "full_name": ass_name,
                    "weight": weight_str,
                    "weight_num": int(weight_str),
                    "style": style_str,
                    "is_variable": False,
                    "path": fpath,
                    "ext": os.path.splitext(fname)[1].lower() or ".ttf",
                    "url": f"/static/fonts/{fname}",
                }
                face_index[fid] = rec
                faces_list.append({
                    "face_id": fid,
                    "weight": weight_str,
                    "style": style_str,
                    "subfamily": weight_str,
                    "is_variable": False,
                    "url": rec["url"],
                    "source": "builtin",
                })
            weights.add(weight_str)

        families_map[fam_name.lower()] = {
            "name": fam_name,
            "value": fam_name,
            "source": "builtin",
            "badge": meta["badge"],
            "desc": meta["desc"],
            "weights": sorted(weights, key=lambda x: int(x)),
            "is_variable": False,
            "faces": faces_list,
        }

    # 2. Scan Adobe CC & Windows PC Fonts
    all_external_faces = _scan_adobe_cc_faces() + _scan_windows_pc_faces()
    for rec in all_external_faces:
        fid = rec["face_id"]
        face_url = f"/api/fonts/file/{fid}"
        rec["url"] = face_url
        face_index[fid] = rec

        fam_key = rec["family"].strip().lower()
        face_payload = {
            "face_id": fid,
            "weight": rec["weight"],
            "style": rec["style"],
            "subfamily": rec["subfamily"],
            "is_variable": rec["is_variable"],
            "url": face_url,
            "source": rec["source"],
        }

        if fam_key in families_map:
            existing = families_map[fam_key]
            # Upgrade pc_system badge to adobe_cc if present in Adobe Creative Cloud
            if existing["source"] == "pc_system" and rec["source"] == "adobe_cc":
                existing["source"] = "adobe_cc"
                existing["badge"] = "ADOBE CC"

            # Avoid duplicating exact weight+style from lower-priority pc_system if adobe_cc already provided it
            dup = any(
                f["weight"] == face_payload["weight"]
                and f["style"] == face_payload["style"]
                and f["source"] in ("builtin", "adobe_cc")
                for f in existing["faces"]
            )
            if not dup or rec["source"] == "adobe_cc":
                existing["faces"].append(face_payload)
            if rec["weight"] not in existing["weights"]:
                existing["weights"].append(rec["weight"])
                existing["weights"].sort(key=lambda x: int(x))
            if rec["is_variable"]:
                existing["is_variable"] = True
        else:
            families_map[fam_key] = {
                "name": rec["family"],
                "value": rec["family"],
                "source": rec["source"],
                "badge": "ADOBE CC" if rec["source"] == "adobe_cc" else "PC FONT",
                "desc": "Adobe Creative Cloud activated font" if rec["source"] == "adobe_cc" else "Installed Windows PC font",
                "weights": [rec["weight"]],
                "is_variable": bool(rec["is_variable"]),
                "faces": [face_payload],
            }

    source_rank = {"builtin": 0, "adobe_cc": 1, "pc_system": 2}
    families = sorted(
        families_map.values(),
        key=lambda f: (source_rank.get(f["source"], 9), f["name"].lower()),
    )

    counts = {
        "builtin": sum(1 for f in families if f["source"] == "builtin"),
        "adobe_cc": sum(1 for f in families if f["source"] == "adobe_cc"),
        "pc_system": sum(1 for f in families if f["source"] == "pc_system"),
        "total": len(families),
    }

    catalog = {
        "counts": counts,
        "families": families,
    }
    return catalog, face_index


def get_font_catalog(refresh: bool = False) -> Dict[str, Any]:
    global _CATALOG_CACHE, _FACE_INDEX
    with _CATALOG_LOCK:
        if _CATALOG_CACHE is None or refresh:
            catalog, face_index = _build_catalog()
            _CATALOG_CACHE = catalog
            _FACE_INDEX = face_index
        return _CATALOG_CACHE


def get_font_face_file(face_id: str) -> Optional[Tuple[str, str, str]]:
    if not face_id:
        return None
    get_font_catalog(refresh=False)
    with _CATALOG_LOCK:
        rec = _FACE_INDEX.get(face_id)
    if not rec:
        return None
    fp = rec.get("path")
    if not fp or not os.path.isfile(fp):
        return None
    ext = rec.get("ext", ".ttf").lower()
    media_type = "font/otf" if ext == ".otf" else "font/ttf"
    download_name = f"{face_id}{ext}"
    return fp, media_type, download_name


def _choose_best_face(family_entry: Dict[str, Any], target_weight: int, target_style: str) -> Optional[Dict[str, Any]]:
    faces = family_entry.get("faces") or []
    if not faces:
        return None

    pref_style = "italic" if str(target_style or "").lower() == "italic" else "normal"
    style_matches = [f for f in faces if f.get("style", "normal") == pref_style]
    pool = style_matches if style_matches else faces

    source_prio = {"builtin": 0, "adobe_cc": 1, "pc_system": 2}
    return min(
        pool,
        key=lambda f: (
            abs(int(f.get("weight", 400)) - target_weight),
            source_prio.get(f.get("source", "pc_system"), 9),
        ),
    )


def resolve_and_stage_font_for_render(
    font_family: Optional[str],
    font_weight: Optional[str] = "900",
    font_style: Optional[str] = "normal",
) -> Dict[str, Any]:
    """
    Resolves a studio, Adobe CC, or Windows PC font family into the exact ASS font name
    and bold flag, copying non-builtin binaries into storage/fonts so libass finds them.
    """
    raw_name = str(font_family or "Montserrat").replace(",", " ").replace("\n", " ").replace("\r", " ").strip()
    if not raw_name:
        raw_name = "Montserrat"

    try:
        target_w = int(font_weight or 900)
    except Exception:
        target_w = 900
    target_style = "italic" if str(font_style or "").lower() == "italic" else "normal"

    # Preserve exact built-in preset mapping with closest available weight binary
    if raw_name in BUILTIN_FONT_MAP:
        all_entries = BUILTIN_FONT_MAP[raw_name]["files"]
        existing_entries = [
            item for item in all_entries
            if os.path.isfile(os.path.join(FONTS_DIR, item[2]))
        ]
        candidates = existing_entries if existing_entries else all_entries
        best = min(
            candidates,
            key=lambda item: (0 if item[1] == target_style else 1, abs(int(item[0]) - target_w)),
        )
        matched_w = int(best[0])
        ass_name = best[3]
        ass_bold_flag = -1 if (ass_name.lower() == raw_name.lower() and matched_w >= 700) else 0
        return {
            "family": raw_name,
            "ass_font_name": ass_name,
            "ass_bold_flag": ass_bold_flag,
            "staged": False,
            "staged_path": None,
            "source": "builtin",
        }

    catalog = get_font_catalog(refresh=False)
    fam_lower = raw_name.lower()
    fam_entry = next((f for f in catalog["families"] if f["name"].lower() == fam_lower), None)
    if not fam_entry:
        # Check if a specific ASS/full name was passed
        with _CATALOG_LOCK:
            direct_rec = next(
                (
                    r for r in _FACE_INDEX.values()
                    if r.get("ass_family", "").lower() == fam_lower or r.get("full_name", "").lower() == fam_lower
                ),
                None,
            )
        if not direct_rec:
            is_heavy = any(k in fam_lower for k in ("black", "extrabold", "bold", "heavy", "ultra"))
            return {
                "family": raw_name,
                "ass_font_name": raw_name,
                "ass_bold_flag": 0 if is_heavy else (-1 if target_w >= 600 else 0),
                "staged": False,
                "staged_path": None,
                "source": "unknown",
            }
        face_rec = direct_rec
    else:
        best_face = _choose_best_face(fam_entry, target_w, target_style)
        if not best_face:
            return {
                "family": raw_name,
                "ass_font_name": raw_name,
                "ass_bold_flag": -1 if target_w >= 600 else 0,
                "staged": False,
                "staged_path": None,
                "source": fam_entry.get("source", "unknown"),
            }
        with _CATALOG_LOCK:
            face_rec = _FACE_INDEX.get(best_face["face_id"])

    if not face_rec:
        return {
            "family": raw_name,
            "ass_font_name": raw_name,
            "ass_bold_flag": -1 if target_w >= 600 else 0,
            "staged": False,
            "staged_path": None,
            "source": "unknown",
        }

    src_path = face_rec.get("path")
    ext = face_rec.get("ext", ".ttf")
    face_id = face_rec.get("face_id", "font")
    staged_filename = f"staged_{face_id}{ext}"
    staged_path = os.path.join(FONTS_DIR, staged_filename)

    staged = False
    if src_path and os.path.isfile(src_path):
        if not os.path.isfile(staged_path) or os.path.getsize(staged_path) != os.path.getsize(src_path):
            try:
                shutil.copy2(src_path, staged_path)
            except OSError:
                pass
        staged = os.path.isfile(staged_path)

    ass_name = face_rec.get("ass_family") or raw_name
    subfam_lower = (face_rec.get("subfamily") or "").lower()
    ass_lower = ass_name.lower()
    face_weight = int(face_rec.get("weight_num", 400))

    # Avoid synthetic double-bold when the staged font face itself carries the weight
    if (
        any(tok in ass_lower for tok in ("black", "heavy", "extrabold", "semibold", "bold", "medium", "light", "thin"))
        or (subfam_lower == "regular" and face_weight >= 600)
        or (abs(face_weight - target_w) <= 100 and face_weight >= 500 and fam_lower != ass_lower)
    ):
        ass_bold_flag = 0
    elif target_w >= 600:
        ass_bold_flag = -1
    else:
        ass_bold_flag = 0

    return {
        "family": raw_name,
        "ass_font_name": ass_name,
        "ass_bold_flag": ass_bold_flag,
        "staged": staged,
        "staged_path": staged_path if staged else None,
        "source": face_rec.get("source", "unknown"),
    }


def get_family_base64_font_face_css(font_family: Optional[str]) -> str:
    """Generates @font-face rules with base64 data URIs for non-builtin font families in DOM rendering."""
    raw_name = str(font_family or "").strip()
    if not raw_name or raw_name in BUILTIN_FONT_MAP:
        return ""

    catalog = get_font_catalog(refresh=False)
    fam_entry = next((f for f in catalog["families"] if f["name"].lower() == raw_name.lower()), None)
    if not fam_entry:
        return ""

    rules = []
    faces = fam_entry.get("faces") or []
    normal_faces = [f for f in faces if f.get("style", "normal") == "normal"]
    italic_faces = [f for f in faces if f.get("style", "normal") == "italic"]

    with _CATALOG_LOCK:
        face_records = {f["face_id"]: _FACE_INDEX.get(f["face_id"]) for f in faces}

    for f in faces[:12]:
        rec = face_records.get(f["face_id"])
        if not rec:
            continue
        fp = rec.get("path")
        if not fp or not os.path.isfile(fp):
            continue
        try:
            with open(fp, "rb") as fp_obj:
                b64 = base64.b64encode(fp_obj.read()).decode("utf-8")
            ext = rec.get("ext", ".ttf").lower()
            mime = "font/opentype" if ext == ".otf" else "font/truetype"
            fmt = "opentype" if ext == ".otf" else "truetype"
            style_decl = f.get("style", "normal")
            same_style_count = len(italic_faces) if style_decl == "italic" else len(normal_faces)
            if f.get("is_variable") or same_style_count == 1:
                weight_decl = "100 900"
            else:
                weight_decl = str(f.get("weight", "400"))

            safe_fam = raw_name.replace("'", "\\'")
            rules.append(
                f"@font-face {{\n"
                f"  font-family: '{safe_fam}';\n"
                f"  font-weight: {weight_decl};\n"
                f"  font-style: {style_decl};\n"
                f"  src: url('data:{mime};charset=utf-8;base64,{b64}') format('{fmt}');\n"
                f"}}"
            )
        except OSError:
            continue
    return "\n".join(rules)


def build_font_faces_css(families: Optional[List[str]] = None) -> str:
    """
    Generates @font-face CSS rules with `font-display: block` pointing to
    `/static/fonts/<filename>` for built-in studio fonts and `/api/fonts/file/<face_id>`
    for Adobe CC / Windows PC fonts.
    """
    catalog = get_font_catalog(refresh=False)
    all_families = catalog.get("families") or []

    requested_map: Optional[Dict[str, str]] = None
    if families is not None:
        requested_map = {}
        for item in families:
            s = str(item or "").strip()
            if s:
                requested_map[s.lower()] = s
        if not requested_map:
            return ""

    rules: List[str] = []
    seen_face_ids = set()

    with _CATALOG_LOCK:
        face_snapshot = dict(_FACE_INDEX)

    for fam_entry in all_families:
        fam_name = str(fam_entry.get("name") or "").strip()
        if not fam_name:
            continue
        fam_lower = fam_name.lower()
        if requested_map is not None and fam_lower not in requested_map:
            continue

        # Preserve caller's exact casing if they requested this family
        emit_family = requested_map[fam_lower] if (requested_map is not None and fam_lower in requested_map) else fam_name
        safe_fam = emit_family.replace("'", "\\'")
        faces = fam_entry.get("faces") or []
        normal_faces = [f for f in faces if f.get("style", "normal") == "normal"]
        italic_faces = [f for f in faces if f.get("style", "normal") == "italic"]

        for f in faces:
            fid = str(f.get("face_id") or "")
            if not fid or fid in seen_face_ids:
                continue
            rec = face_snapshot.get(fid)
            if not rec:
                continue
            seen_face_ids.add(fid)

            if rec.get("source") == "builtin":
                fname = os.path.basename(str(rec.get("path") or ""))
                url = rec.get("url") or f"/static/fonts/{fname}"
            else:
                if not get_font_face_file(fid):
                    continue
                url = f"/api/fonts/file/{fid}"

            ext = str(rec.get("ext") or os.path.splitext(str(rec.get("path") or ""))[1] or ".ttf").lower()
            fmt = "opentype" if ext == ".otf" else "truetype"
            style_decl = f.get("style", "normal")
            same_style_count = len(italic_faces) if style_decl == "italic" else len(normal_faces)
            if f.get("is_variable") or same_style_count == 1:
                weight_decl = "100 900"
            else:
                weight_decl = str(f.get("weight", "400"))

            rules.append(
                f"@font-face {{\n"
                f"  font-family: '{safe_fam}';\n"
                f"  font-weight: {weight_decl};\n"
                f"  font-style: {style_decl};\n"
                f"  font-display: block;\n"
                f"  src: url('{url}') format('{fmt}');\n"
                f"}}"
            )

    return "\n".join(rules)
