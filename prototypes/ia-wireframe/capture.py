import asyncio, sys, pathlib
from playwright.async_api import async_playwright
D = pathlib.Path(__file__).parent; OUT = D/'out'; URL = (D/'index.html').as_uri()
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width':1440,'height':900}, device_scale_factor=1)
        pg = await ctx.new_page(); errs=[]
        pg.on('pageerror', lambda e: errs.append(str(e)))
        for v in 'ABC':
            await pg.goto(f'{URL}?variant={v}')
            await pg.evaluate("document.querySelector('.switcher')?.remove()")
            await pg.screenshot(path=str(OUT/f'{v}-inbox.png'))
            await pg.goto(f'{URL}?variant={v}')
            await pg.click('[data-dossier="ACME"].chip'); await pg.click('#cite3')
            await pg.evaluate("document.querySelector('.switcher')?.remove()")
            await pg.screenshot(path=str(OUT/f'{v}-dossier.png'))
        await ctx.close()
        vctx = await b.new_context(viewport={'width':1440,'height':900}, record_video_dir=str(OUT/'vid'), record_video_size={'width':1440,'height':900})
        vp = await vctx.new_page(); vp.on('pageerror', lambda e: errs.append(str(e)))
        await vp.goto(f'{URL}?variant=A&tour=1')
        await vp.wait_for_function('window.__tourDone === true', timeout=180000)
        await vctx.close(); await b.close()
        print('errors:', errs)
asyncio.run(main())
