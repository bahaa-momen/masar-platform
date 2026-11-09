import sys
from PIL import Image, ImageDraw
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
S = sys.argv[1]
img = Image.new('RGB', (640, 360), (20, 110, 80)); d = ImageDraw.Draw(img); d.rectangle([40, 40, 600, 320], outline=(230, 200, 90), width=8); d.text((60, 160), S, fill=(255, 255, 255))
img.save('pic.png', pnginfo=None); img.save('pic.jpg', quality=85, comment=S.encode())
img.save('pic-arabic-name.png')
open('evil.svg', 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><script>window.parent.__svgRan = true; document.title="{S}";</script><rect width="200" height="100" fill="#2a7"/><text x="10" y="55">{S}</text></svg>')
pdfmetrics.registerFont(TTFont('DejaVu', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'))
c = canvas.Canvas('doc3.pdf', pagesize=A4); c.setTitle(S)
for i, (txt, ar) in enumerate([('Page one — English text', 'الصفحة الأولى'), ('Page two — linked', 'الصفحة الثانية'), ('Page three', 'الصفحة الثالثة')], 1):
    c.setFont('DejaVu', 22); c.drawString(72, 760, txt); c.drawString(72, 720, ar); c.drawString(72, 680, f'{S} p{i}')
    if i == 2: c.linkURL('https://example.org/', (72, 600, 300, 640)); c.drawString(72, 610, 'example.org link')
    c.showPage()
c.save()
pdfmetrics.registerFont(UnicodeCIDFont('HeiseiMin-W3'))
c = canvas.Canvas('cjk.pdf', pagesize=A4); c.setFont('HeiseiMin-W3', 24); c.drawString(72, 760, '日本語のテキスト'); c.setFont('DejaVu', 14); c.drawString(72, 700, S); c.save()
