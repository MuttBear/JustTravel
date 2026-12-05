#!/usr/bin/env python3
"""Renders the artwork pack with headless Chrome (Playwright).
Run from the repo root:  python3 tools/art/render.py out_dir"""
import asyncio, sys, os, subprocess, time
from playwright.async_api import async_playwright
ART = [('hero-top-1920x1080', 'hero', 1920, 1080, False), ('hero-clean-1920x1080', 'heroclean', 1920, 1080, False),
       ('hero-bottom-1240x1080', 'herobottom', 1240, 1080, False), ('icon-1024', 'icon', 1024, 1024, False),
       ('icon-512', 'icon', 512, 512, False), ('cover-600x900', 'cover', 600, 900, False),
       ('banner-920x430', 'banner', 920, 430, False), ('logo-1600x700', 'logo', 1600, 700, True)]
async def main(out):
    os.makedirs(out, exist_ok=True)
    srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8799'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1)
    try:
        async with async_playwright() as p:
            exe = '/usr/bin/google-chrome' if os.path.exists('/usr/bin/google-chrome') else None
            b = await p.chromium.launch(executable_path=exe)
            for name, kind, w, h, transparent in ART:
                pg = await b.new_page(viewport={'width': w, 'height': h})
                pg.on('pageerror', lambda e: print('ERR', e))
                await pg.goto(f'http://localhost:8799/tools/art/render.html?kind={kind}&w={w}&h={h}')
                await pg.wait_for_function('window.done === true', timeout=30000)
                await pg.screenshot(path=f'{out}/{name}.png', omit_background=transparent)
                await pg.close(); print('rendered', name)
            await b.close()
    finally:
        srv.terminate()
asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else 'art-out'))
