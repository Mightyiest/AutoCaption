import sys
import os
import json
import argparse
import tempfile
import subprocess
import ctypes
from ctypes import wintypes

class OPENFILENAMEW(ctypes.Structure):
    _fields_ = [
        ("lStructSize", wintypes.DWORD),
        ("hwndOwner", wintypes.HWND),
        ("hInstance", wintypes.HINSTANCE),
        ("lpstrFilter", wintypes.LPCWSTR),
        ("lpstrCustomFilter", wintypes.LPWSTR),
        ("nMaxCustFilter", wintypes.DWORD),
        ("nFilterIndex", wintypes.DWORD),
        ("lpstrFile", wintypes.LPWSTR),
        ("nMaxFile", wintypes.DWORD),
        ("lpstrFileTitle", wintypes.LPWSTR),
        ("nMaxFileTitle", wintypes.DWORD),
        ("lpstrInitialDir", wintypes.LPCWSTR),
        ("lpstrTitle", wintypes.LPCWSTR),
        ("Flags", wintypes.DWORD),
        ("nFileOffset", wintypes.WORD),
        ("nFileExtension", wintypes.WORD),
        ("lpstrDefExt", wintypes.LPCWSTR),
        ("lCustData", wintypes.LPARAM),
        ("lpfnHook", ctypes.c_void_p),
        ("lpTemplateName", wintypes.LPCWSTR),
        ("pvReserved", ctypes.c_void_p),
        ("dwReserved", wintypes.DWORD),
        ("FlagsEx", wintypes.DWORD),
    ]

OFN_EXPLORER = 0x00080000
OFN_FILEMUSTEXIST = 0x00001000
OFN_PATHMUSTEXIST = 0x00000800
OFN_NOCHANGEDIR = 0x00000008
OFN_DONTADDTORECENT = 0x02000000

def pick_file_win32() -> tuple:
    """Uses native Win32 comdlg32.GetOpenFileNameW for instant, foreground file picker with 0 startup delay."""
    if sys.platform != "win32":
        raise NotImplementedError("Win32 picker is only available on Windows")

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.GetForegroundWindow.argtypes = []
    user32.GetForegroundWindow.restype = wintypes.HWND

    comdlg32 = ctypes.WinDLL("comdlg32", use_last_error=True)
    comdlg32.GetOpenFileNameW.argtypes = [ctypes.POINTER(OPENFILENAMEW)]
    comdlg32.GetOpenFileNameW.restype = wintypes.BOOL
    comdlg32.CommDlgExtendedError.argtypes = []
    comdlg32.CommDlgExtendedError.restype = wintypes.DWORD

    # Double-null terminated filter pairs kept alive in a mutable C buffer
    filter_str = (
        "Video & Audio Files\0*.mp4;*.mov;*.mkv;*.webm;*.avi;*.m4v;*.mp3;*.wav;*.m4a;*.aac;*.flac\0"
        "Video Files (*.mp4;*.mov;*.mkv;*.webm;*.avi;*.m4v)\0*.mp4;*.mov;*.mkv;*.webm;*.avi;*.m4v\0"
        "Audio Files (*.mp3;*.wav;*.m4a;*.aac;*.flac)\0*.mp3;*.wav;*.m4a;*.aac;*.flac\0"
        "All Files (*.*)\0*.*\0\0"
    )
    filter_buf = ctypes.create_unicode_buffer(filter_str)
    title_buf = ctypes.create_unicode_buffer("Select Video to Link (AutoCaption Zero-Copy)")
    file_buf = ctypes.create_unicode_buffer(4096)

    hwnd = user32.GetForegroundWindow()

    ofn = OPENFILENAMEW()
    ofn.lStructSize = ctypes.sizeof(OPENFILENAMEW)
    ofn.hwndOwner = hwnd
    ofn.lpstrFilter = ctypes.cast(filter_buf, wintypes.LPCWSTR)
    ofn.nFilterIndex = 1
    ofn.lpstrFile = ctypes.cast(file_buf, wintypes.LPWSTR)
    ofn.nMaxFile = 4096
    ofn.lpstrTitle = ctypes.cast(title_buf, wintypes.LPCWSTR)
    ofn.Flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_DONTADDTORECENT

    ok = comdlg32.GetOpenFileNameW(ctypes.byref(ofn))
    if ok:
        selected = file_buf.value
        if selected and os.path.isfile(selected):
            return (False, os.path.normpath(selected))
        return (True, "")
    else:
        err = comdlg32.CommDlgExtendedError()
        if err != 0:
            raise RuntimeError(f"GetOpenFileNameW error: {err}")
        return (True, "")  # User cancelled cleanly

def pick_file_tkinter() -> tuple:
    """Fallback to Tkinter file picker dialog."""
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    try:
        root.attributes('-topmost', True)
    except Exception:
        pass
    root.update()
    file_path = filedialog.askopenfilename(
        parent=root,
        title="Select Video to Link (AutoCaption Zero-Copy)",
        filetypes=[
            ("Video & Audio Files", "*.mp4 *.mov *.mkv *.webm *.avi *.m4v *.mp3 *.wav *.m4a *.aac *.flac"),
            ("Video Files", "*.mp4 *.mov *.mkv *.webm *.avi *.m4v"),
            ("Audio Files", "*.mp3 *.wav *.m4a *.aac *.flac"),
            ("All Files", "*.*")
        ]
    )
    try:
        root.destroy()
    except Exception:
        pass
    if not file_path:
        return (True, "")  # User cancelled cleanly
    norm = os.path.normpath(file_path)
    return (False, norm) if os.path.isfile(norm) else (True, "")

def pick_file_powershell() -> tuple:
    """Fallback to PowerShell OpenFileDialog."""
    ps_code = """
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.OpenFileDialog
$f.Filter = "Video & Audio Files (*.mp4;*.mov;*.mkv;*.webm;*.avi;*.mp3;*.wav)|*.mp4;*.mov;*.mkv;*.webm;*.avi;*.mp3;*.wav|All Files (*.*)|*.*"
$f.Title = "Select Video to Link (AutoCaption Zero-Copy)"
$f.RestoreDirectory = $true
$f.Multiselect = $false
$res = $f.ShowDialog()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::WriteLine($f.FileName)
} else {
    [Console]::WriteLine("__CANCELLED__")
}
"""
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False, encoding="utf-8") as tmp:
            tmp.write(ps_code)
            tmp_path = tmp.name

        run_res = subprocess.run(
            ["powershell", "-STA", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", tmp_path],
            capture_output=True,
            text=True,
            timeout=180
        )
        selected = run_res.stdout.strip()
        if not selected or selected == "__CANCELLED__":
            return (True, "")  # User cancelled cleanly
        norm = os.path.normpath(selected)
        return (False, norm) if os.path.isfile(norm) else (True, "")
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except Exception:
                pass

def pick_file() -> dict:
    # 1. Try Win32 ctypes first (instant, standard on Windows, foreground focus)
    try:
        cancelled, path = pick_file_win32()
        if cancelled:
            return {"cancelled": True}
        if path:
            return {"cancelled": False, "file_path": path}
    except Exception as e:
        sys.stderr.write(f"Win32 picker error: {e}\n")

    # 2. Try Tkinter (fallback)
    try:
        cancelled, path = pick_file_tkinter()
        if cancelled:
            return {"cancelled": True}
        if path:
            return {"cancelled": False, "file_path": path}
    except Exception as e:
        sys.stderr.write(f"Tkinter picker error: {e}\n")

    # 3. Fallback to PowerShell script
    try:
        cancelled, path = pick_file_powershell()
        if cancelled:
            return {"cancelled": True}
        if path:
            return {"cancelled": False, "file_path": path}
    except Exception as e:
        sys.stderr.write(f"PowerShell picker error: {e}\n")

    return {"cancelled": True}


def pick_folder_tkinter(initial_dir: str = "") -> tuple:
    """Native folder picker via Tkinter askdirectory."""
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    try:
        root.attributes('-topmost', True)
    except Exception:
        pass
    root.update()
    init_arg = initial_dir if initial_dir and os.path.isdir(initial_dir) else None
    folder_path = filedialog.askdirectory(
        parent=root,
        title="Select Batch Export Output Folder",
        initialdir=init_arg,
        mustexist=False,
    )
    try:
        root.destroy()
    except Exception:
        pass
    if not folder_path:
        return (True, "")
    return (False, os.path.normpath(folder_path))


def pick_folder_powershell(initial_dir: str = "") -> tuple:
    """Fallback folder picker via PowerShell FolderBrowserDialog."""
    safe_init = initial_dir.replace("'", "''") if initial_dir and os.path.isdir(initial_dir) else ""
    init_line = f"$d.SelectedPath = '{safe_init}'" if safe_init else ""
    ps_code = f"""
Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = "Select Batch Export Output Folder"
$d.ShowNewFolderButton = $true
{init_line}
$res = $d.ShowDialog()
if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $d.SelectedPath) {{
    [Console]::WriteLine($d.SelectedPath)
}} else {{
    [Console]::WriteLine("__CANCELLED__")
}}
"""
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False, encoding="utf-8") as tmp:
            tmp.write(ps_code)
            tmp_path = tmp.name

        run_res = subprocess.run(
            ["powershell", "-STA", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", tmp_path],
            capture_output=True,
            text=True,
            timeout=180,
        )
        selected = run_res.stdout.strip()
        if not selected or selected == "__CANCELLED__":
            return (True, "")
        return (False, os.path.normpath(selected))
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except Exception:
                pass


def pick_folder(initial_dir: str = "") -> dict:
    """Pick a local folder via Tkinter, falling back to PowerShell."""
    try:
        cancelled, path = pick_folder_tkinter(initial_dir)
        if cancelled:
            return {"cancelled": True}
        if path:
            return {"cancelled": False, "folder_path": path}
    except Exception as e:
        sys.stderr.write(f"Tkinter folder picker error: {e}\n")

    try:
        cancelled, path = pick_folder_powershell(initial_dir)
        if cancelled:
            return {"cancelled": True}
        if path:
            return {"cancelled": False, "folder_path": path}
    except Exception as e:
        sys.stderr.write(f"PowerShell folder picker error: {e}\n")

    return {"cancelled": True}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="AutoCaption Native File/Folder Picker")
    parser.add_argument("--mode", choices=["file", "folder"], default="file")
    parser.add_argument("--initial-dir", default="")
    args = parser.parse_args()

    result = pick_folder(args.initial_dir) if args.mode == "folder" else pick_file()
    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()

