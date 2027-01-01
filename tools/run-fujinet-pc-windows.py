"""Run the FujiNet Go ColecoVision firmware without starting its emulator."""

import argparse
import configparser
import ctypes
import os
import time
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path, help="Extracted FujiNet Go ColecoVision Windows ZIP")
    args = parser.parse_args()
    package = args.package.resolve()
    runtime = package / "fujinet"
    config = runtime / "fnconfig.ini"
    paths = [runtime, config, runtime / "SD", runtime / "data"]
    dll = package / "fujinet.dll"
    if not all(path.exists() for path in [dll, *paths]):
        parser.error("The folder must contain fujinet.dll and its fujinet runtime directory.")

    settings = configparser.ConfigParser()
    settings.read(config)
    port = settings.getint("BOIP", "port", fallback=11502)
    if not settings.getboolean("BOIP", "enabled", fallback=False):
        parser.error("Enable BoIP in the package's fujinet/fnconfig.ini.")

    os.environ["FUJINET_RUNTIME_ROOT"] = str(runtime)
    os.environ["FUJINET_WEBUI_BIND"] = "127.0.0.1:11503"
    library = ctypes.CDLL(str(dll))
    start = library.fujinet_desktop_start_runtime
    start.argtypes = [ctypes.c_char_p] * 4 + [ctypes.c_int]
    start.restype = ctypes.c_bool
    stop = library.fujinet_desktop_stop_runtime
    stop.restype = None
    last_error = library.fujinet_desktop_last_error_message
    last_error.restype = ctypes.c_char_p
    if not start(*(os.fsencode(path) for path in paths), port):
        error = last_error()
        raise SystemExit(error.decode(errors="replace") if error else "FujiNet-PC failed to start.")
    print(f"FujiNet-PC started. Run the bridge with BoIP port {port}.", flush=True)
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        stop()


if __name__ == "__main__":
    main()
