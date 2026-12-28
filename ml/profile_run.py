"""Measure the actual Python worker rather than Windows' venv launcher."""

import ctypes
import runpy
import sys
from ctypes import wintypes
from time import perf_counter

from b_data import B, write


def peak_mib():
    class Counters(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD),
            ("faults", wintypes.DWORD),
            ("peak", ctypes.c_size_t),
            ("current", ctypes.c_size_t),
            ("rest", ctypes.c_size_t * 6),
        ]

    counters = Counters()
    size = ctypes.sizeof(counters)
    handle = ctypes.c_void_p(-1)
    if not ctypes.windll.psapi.GetProcessMemoryInfo(
        handle, ctypes.byref(counters), size
    ):
        raise ctypes.WinError()
    return counters.peak / 2**20


if __name__ == "__main__":
    paired = "--full" in sys.argv
    start = perf_counter()
    runpy.run_module("b_scenario" if paired else "b_publish", run_name="__main__")
    write(
        B / ("paired-runtime.json" if paired else "producer-runtime.json"),
        dict(seconds=perf_counter() - start, peakMiB=peak_mib()),
    )
