"""Install the two modules in a local Wayfinder checkout; never commits or pushes."""
from pathlib import Path
import shutil, sys
root=Path(sys.argv[1] if len(sys.argv)>1 else '.').resolve()
source=Path(__file__).resolve().parent
html=root/'index.html'
if not html.is_file() or not (root/'app.js').is_file(): raise SystemExit('Pass the Wayfinder checkout directory.')
s=html.read_text(encoding='utf-8'); app=(root/'app.js').read_text(encoding='utf-8')
for token in ['function setCustomPoint(', 'function changePlan(', 'const project =']:
    if token not in app: raise SystemExit('App changed; review integration manually: '+token)
for token in ['id="route-transform"','class="panel"','class="official"']:
    if token not in s: raise SystemExit('HTML changed; review integration manually: '+token)
for name in ['live-data.mjs','wayfinder-live.mjs']:
    dest=root/name
    if dest.exists() and dest.read_bytes()!=(source/name).read_bytes(): raise SystemExit('Existing different module: '+name)
for name in ['live-data.mjs','wayfinder-live.mjs']:
    if (source/name).resolve()!=(root/name).resolve(): shutil.copy2(source/name,root/name)
tag='<script type="module" src="wayfinder-live.mjs"></script>'
if tag not in s:
    if '</body>' not in s: raise SystemExit('No closing body tag')
    html.write_text(s.replace('</body>',tag+'\n</body>',1),encoding='utf-8')
print('Installed locally. Serve over HTTP and test all three sources before deployment.')
