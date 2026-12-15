"""Package the built local studio into a single browser-openable HTML file."""
import argparse
import base64
import html as markup
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "dist"


def make_html():
    html = (ROOT / "index.html").read_text()
    photos = {p.name: f"data:image/{'png' if p.suffix == '.png' else 'jpeg'};base64,"
              + base64.b64encode(p.read_bytes()).decode()
              for p in sorted((ROOT / "data/photo-samples").glob("*.[pj][np]g"))}
    html = html.replace("</head>", "<script>window.PHARMA_PHOTOS=" + json.dumps(photos)
                        + "</script></head>")
    icon = "data:image/svg+xml;base64," + base64.b64encode((ROOT / "icon.svg").read_bytes()).decode()
    html = html.replace('href="icon.svg"', f'href="{icon}"')
    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', lambda m: "<style>" + (ROOT / m[1]).read_text() + "</style>", html)
    html = html.replace('<script src="editor.js">', '<script src="vendor/rdkit-browser.js"></script><script src="editor.js">')

    def script(match):
        content = (ROOT / match[1]).read_text().replace('"icon.svg"', f'"{icon}"')
        return "<script>" + re.sub(r"</script", lambda _: r"<\/script", content, flags=re.I) + "</script>"
    notice = markup.escape((ROOT / "vendor/JS-NOTICES.txt").read_text())
    html = html.replace("</body>", '<template id="third-party-licenses"><pre>' + notice + '</pre></template></body>')
    return re.sub(r'<script src="([^"]+)"></script>', script, html)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    destination = parser.parse_args().output
    destination.write_text(make_html())
