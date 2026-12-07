"""Seeded per-asset GLB exporter entry point for scripts/blender/ (Ticket 39).

Delegates to `export_assets.main()` so every city/suburban/rural building, prop,
RV, animal, farm structure and crop exports as its own Y-up GLB with deduplicated
externalized WebP textures and a validated `catalog.json` manifest.

Usage:
    blender -b --factory-startup --python scripts/blender/export_glb.py -- \\
        --out scripts/blender/assets/catalog --seed 7 --validate
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import export_assets  # noqa: E402


def main():
    export_assets.main()


if __name__ == "__main__":
    main()
