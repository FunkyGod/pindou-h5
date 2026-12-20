# -*- coding: utf-8 -*-
"""设计关卡像素矩阵（先生成预览，再烘进 data.js）"""
import math
from PIL import Image, ImageDraw

def new_grid(W, H): return [['.'] * W for _ in range(H)]

def ellipse(cx, cy, rx, ry):
    out = set()
    for r in range(int(cy - ry) - 1, int(cy + ry) + 2):
        for c in range(int(cx - rx) - 1, int(cx + rx) + 2):
            if ((c - cx) / rx) ** 2 + ((r - cy) / ry) ** 2 <= 1.0:
                out.add((r, c))
    return out

def capsule(x0, y0, x1, y1, w):
    out = set()
    r0, r1 = int(min(y0, y1) - w), int(max(y0, y1) + w) + 1
    c0, c1 = int(min(x0, x1) - w), int(max(x0, x1) + w) + 1
    for r in range(r0, r1 + 1):
        for c in range(c0, c1 + 1):
            dx, dy = x1 - x0, y1 - y0
            L2 = dx * dx + dy * dy
            t = 0 if L2 == 0 else max(0, min(1, ((c - x0) * dx + (r - y0) * dy) / L2))
            px, py = x0 + t * dx, y0 + t * dy
            if (c - px) ** 2 + (r - py) ** 2 <= (w / 2.0) ** 2:
                out.add((r, c))
    return out

def stamp_flower(grid, cx, cy, petal_r, dist, fill, inner, center, center_r, outline='K', inner_r=0.0):
    H, W = len(grid), len(grid[0])
    petals = set()
    for k in range(5):
        a = -math.pi / 2 + k * 2 * math.pi / 5
        px, py = cx + math.cos(a) * dist, cy + math.sin(a) * dist
        petals |= ellipse(px, py, petal_r, petal_r)
    # 花瓣上的深色小尖（樱花花瓣缺口）：在每片花瓣外侧挖一个小点
    # 描边
    out = set()
    for (r, c) in petals:
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                rr, cc = r + dr, c + dc
                if 0 <= rr < H and 0 <= cc < W and (rr, cc) not in petals:
                    out.add((rr, cc))
    for (r, c) in petals:
        if 0 <= r < H and 0 <= c < W: grid[r][c] = fill
    for (r, c) in out:
        if 0 <= r < H and 0 <= c < W: grid[r][c] = outline
    # 花瓣内层深色晕染（靠近花心的一圈）+ 花瓣外侧小缺口
    if inner:
        for (r, c) in petals:
            if 0 <= r < H and 0 <= c < W and grid[r][c] == fill:
                if (r - cy) ** 2 + (c - cx) ** 2 <= (dist * 0.86 + petal_r * 0.45) ** 2:
                    grid[r][c] = inner
        for k in range(5):
            a = -math.pi / 2 + k * 2 * math.pi / 5
            rr = int(round(cy + math.sin(a) * (dist + petal_r - 0.5)))
            cc = int(round(cx + math.cos(a) * (dist + petal_r - 0.5)))
            if 0 <= rr < H and 0 <= cc < W and grid[rr][cc] in (fill, inner):
                grid[rr][cc] = inner if inner != fill else fill
    if center:
        cen = ellipse(cx, cy, center_r, center_r)
        for (r, c) in cen:
            if 0 <= r < H and 0 <= c < W: grid[r][c] = center
    # 中心点高光
    return

def stamp_leaf(grid, cx, cy, rx, ry, color, outline='K'):
    cells = ellipse(cx, cy, rx, ry)
    H, W = len(grid), len(grid[0])
    out = set()
    for (r, c) in cells:
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                rr, cc = r + dr, c + dc
                if 0 <= rr < H and 0 <= cc < W and (rr, cc) not in cells:
                    out.add((rr, cc))
    for (r, c) in out:
        if 0 <= r < H and 0 <= c < W:
            if grid[r][c] == '.': grid[r][c] = outline
    for (r, c) in cells:
        if 0 <= r < H and 0 <= c < W: grid[r][c] = color

def paint(grid, cells, ch):
    H, W = len(grid), len(grid[0])
    for (r, c) in cells:
        if 0 <= r < H and 0 <= c < W: grid[r][c] = ch

def setc(grid, r, c, ch):
    H, W = len(grid), len(grid[0])
    if 0 <= r < H and 0 <= c < W: grid[r][c] = ch

def outline_shape(grid, cells, ch='K', only_if=None):
    H, W = len(grid), len(grid[0])
    out = set()
    for (r, c) in cells:
        for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            rr, cc = r + dr, c + dc
            if 0 <= rr < H and 0 <= cc < W and (rr, cc) not in cells:
                if only_if is None or grid[rr][cc] == only_if:
                    out.add((rr, cc))
    for (r, c) in out:
        grid[r][c] = ch

def preview(grid, palette, name, cell=22):
    H, W = len(grid), len(grid[0])
    im = Image.new('RGB', (W * cell + 32, H * cell + 32), '#DCC7F5')
    d = ImageDraw.Draw(im)
    for r in range(H):
        for c in range(W):
            ch = grid[r][c]
            if ch == '.' or ch not in palette: continue
            x = 16 + c * cell; y = 16 + r * cell
            d.rounded_rectangle([x + 1, y + 1, x + cell - 1, y + cell - 1], radius=int(cell * 0.42), fill=palette[ch], outline='#4a2a24')
    im.save(name)
    return im

PAL_BUNNY = {'K': '#743A32', 'P': '#F7A6C4', 'L': '#FFD9E8', 'W': '#FFF6EA', 'R': '#EE6C9B',
             'G': '#A5D84B', 'g': '#6FA53A', 'Y': '#FFD052', 'H': '#FFE9F2'}
PAL_WHALE = {'K': '#743A32', 'N': '#3A3570', 'B': '#6FA8F2', 'b': '#A9D4FF', 'I': '#4D7FE0', 'W': '#FFF6EA', 'P': '#F7A6C4',
             'R': '#F26D9A', 'c': '#C94F7E', 'Y': '#FFD052', 'y': '#D99A2B', 'G': '#7FCB6A', 'g': '#4E9E55',
             'S': '#E8C690', 's': '#C89A5E', 'V': '#B69AE8', 'v': '#8C6FC4', 'O': '#FFA94D'}

def save_rows(grid, var):
    rows = [''.join(r) for r in grid]
    print('    %s: [' % var)
    for r in rows: print("      '%s'," % r)
    print('    ],')

# ============================================================
# 第 13 关 · 樱花兔兔  (30 x 32)
# ============================================================
if __name__ == '__main__':
    W, H = 30, 32
    g = new_grid(W, H)
    # 1) 后景：两侧叶片
    stamp_leaf(g, 3.0, 16.2, 3.0, 2.0, 'G')
    stamp_leaf(g, 0.8, 17.8, 1.9, 1.4, 'g')
    stamp_leaf(g, 5.4, 18.6, 2.0, 1.4, 'G')
    stamp_leaf(g, 26.8, 16.4, 2.8, 2.0, 'G')
    stamp_leaf(g, 29.0, 18.0, 1.8, 1.4, 'g')
    stamp_leaf(g, 24.6, 18.8, 2.0, 1.4, 'G')
    # 2) 兔耳
    earL = capsule(11.2, 11.0, 8.6, 4.2, 5.0)
    earR = capsule(19.0, 11.0, 21.6, 4.4, 5.0)
    paint(g, earL | earR, 'P')
    paint(g, capsule(11.2, 10.2, 8.9, 5.0, 2.2), 'L')
    paint(g, capsule(19.0, 10.2, 21.3, 5.2, 2.2), 'L')
    paint(g, ellipse(11.0, 11.8, 1.8, 1.4), 'R')
    paint(g, ellipse(19.4, 12.0, 1.8, 1.4), 'R')
    # 3) 头部 + 描边
    head = ellipse(15.0, 16.8, 9.2, 8.2) | ellipse(15.0, 19.0, 8.0, 6.0)
    paint(g, head, 'P')
    bunny = earL | earR | head
    outline_shape(g, bunny, 'K', only_if='.')
    # 4) 脸部奶油色 + 五官
    paint(g, ellipse(15.0, 19.2, 6.2, 5.0), 'W')
    paint(g, ellipse(8.6, 19.8, 1.7, 1.2), 'R')
    paint(g, ellipse(21.4, 19.8, 1.7, 1.2), 'R')
    for (r, c) in [(16,9),(15,10),(15,11),(16,12),(16,17),(15,18),(15,19),(16,20)]:
        setc(g, r, c, 'K')
    for (r, c) in [(17,14),(17,15),(18,14),(18,15)]:
        setc(g, r, c, 'R')
    for (r, c) in [(19,13),(19,16),(20,14),(20,15)]:
        setc(g, r, c, 'K')
    # 5) 前景：樱花（遮住头部下沿两侧，不遮五官）
    stamp_flower(g, 6.6, 25.6, 2.5, 3.4, 'L', 'P', 'Y', 1.5)
    stamp_flower(g, 23.8, 25.8, 2.5, 3.4, 'L', 'P', 'Y', 1.5)
    stamp_flower(g, 4.4, 12.6, 1.5, 2.2, 'L', 'P', 'Y', 0.9)
    stamp_flower(g, 25.4, 12.4, 1.5, 2.2, 'L', 'P', 'Y', 0.9)
    # 6) 底部草地
    for cx, w in ((4.0, 4.5), (14.5, 6.0), (25.0, 4.5)):
        cells = ellipse(cx, 30.2, w, 1.9)
        paint(g, cells, 'G')
    for r in range(H):
        for c in range(W):
            if g[r][c] == 'G' and r == 29 and (c % 4 == 0):
                g[r][c] = 'g'
    # 7) 漂浮花瓣
    for (cx, cy) in ((3.5, 4.2), (25.5, 4.0), (27.4, 22.4)):
        paint(g, ellipse(cx, cy, 1.5, 1.0), 'L')
        setc(g, int(cy) - 1, int(cx), 'P')
    preview(g, PAL_BUNNY, 'tools/_p_bunny.png')
    save_rows(g, 'PATTERN_BUNNY')

    # ============================================================
    # 第 14 关 · 海洋鲸鲸  (34 x 32)
    # ============================================================
    W2, H2 = 34, 32
    g2 = new_grid(W2, H2)

    def ring_of(reg, only=None):
        ring = set()
        for (r, c) in reg:
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    rr, cc = r + dr, c + dc
                    if 0 <= rr < H2 and 0 <= cc < W2 and (rr, cc) not in reg:
                        if only is None or g2[rr][cc] in only:
                            ring.add((rr, cc))
        return ring

    def blob(reg, col, out, only=('.', 'S', 's')):
        ring = ring_of(reg, only)
        paint(g2, reg, col)
        for (r, c) in ring:
            if g2[r][c] in only:
                g2[r][c] = out

    # 1) 气泡（左上，靠边）
    for (cx, cy, rr) in ((3.4, 4.0, 2.0), (7.6, 2.0, 1.4), (2.2, 9.4, 1.3)):
        bub = ellipse(cx, cy, rr, rr)
        paint(g2, bub, 'b')
        for (r, c) in ring_of(bub, ('.',)):
            g2[r][c] = 'I'
        setc(g2, int(cy - rr * 0.4), int(cx - rr * 0.4), 'W')

    # 2) 海草（最后面）
    for (x0, y0, x1, y1, w) in (
        (1.4, 27.0, 1.4, 15.5, 2.4),
        (33.0, 27.0, 33.0, 14.5, 2.4),
        (4.0, 28.0, 4.6, 22.0, 2.0),
        (30.2, 28.0, 29.6, 21.0, 2.0)):
        reg = capsule(x0, y0, x1, y1, w)
        blob(reg, 'G', 'g', ('.',))

    # 3) 沙地
    sand = ellipse(17.0, 31.2, 17.5, 3.4)
    paint(g2, sand, 'S')
    for (r, c) in [(28, 5), (28, 11), (28, 20), (28, 28), (29, 8), (29, 15), (29, 23), (29, 31), (30, 3), (30, 13), (30, 19), (30, 26), (31, 7), (31, 17), (31, 29)]:
        if g2[r][c] == 'S': setc(g2, r, c, 's')

    # 4) 珊瑚（左、右）
    coralL = capsule(4.0, 28.0, 4.0, 20.5, 3.0) | capsule(4.2, 24.5, 1.6, 21.6, 2.4) | capsule(4.4, 24.0, 7.4, 21.0, 2.4)
    blob(coralL, 'R', 'c', ('.', 'S', 's'))
    coralR = capsule(28.6, 28.0, 29.2, 21.6, 2.8) | capsule(29.0, 25.0, 31.8, 22.4, 2.2)
    blob(coralR, 'R', 'c', ('.', 'S', 's'))

    # 5) 海星（黄）
    star = ellipse(9.8, 26.6, 2.0, 2.0)
    for k in range(5):
        a = -math.pi / 2 + k * 2 * math.pi / 5
        star |= capsule(9.8, 26.6, 9.8 + math.cos(a) * 2.7, 26.6 + math.sin(a) * 2.7, 2.0)
    blob(star, 'Y', 'K', ('.', 'S', 's'))
    for (r, c) in [(25, 9), (27, 11), (26, 12), (28, 9)]:
        if g2[r][c] == 'Y': setc(g2, r, c, 'O')

    # 6) 大贝壳（粉白条纹）
    shell = {p for p in ellipse(19.8, 26.0, 4.0, 3.1) if p[0] >= 23}
    ring = ring_of(shell, ('.', 'S', 's'))
    for (r, c) in shell:
        g2[r][c] = 'P' if ((c - 19) % 4 < 2) else 'W'
    for (r, c) in ring:
        if g2[r][c] in ('.', 'S', 's'): g2[r][c] = 'v'

    # 7) 紫色小贝壳
    blob(ellipse(5.6, 28.4, 2.3, 1.4), 'V', 'v', ('.', 'S', 's'))
    blob(ellipse(27.2, 28.6, 1.9, 1.2), 'V', 'v', ('.', 'S', 's'))

    # 8) 鲸鱼尾巴 + 身体
    tail = capsule(22.5, 14.6, 27.6, 11.4, 3.2) | ellipse(28.8, 7.4, 2.8, 2.1) | ellipse(31.2, 10.2, 1.8, 2.8)
    body = ellipse(15.0, 14.2, 10.0, 8.0)
    whale = tail | body
    ring = ring_of(whale, ('.',))
    paint(g2, tail, 'B')
    paint(g2, body, 'B')
    for (r, c) in ring:
        g2[r][c] = 'N'
    # 深蓝层次 / 浅蓝高光
    for r in range(H2):
        for c in range(W2):
            if (r, c) in body:
                if ((c - 21.5) / 4.6) ** 2 + ((r - 18.4) / 4.2) ** 2 <= 1.0 and g2[r][c] == 'B':
                    g2[r][c] = 'I'
                if ((c - 9.6) / 2.8) ** 2 + ((r - 9.4) / 1.4) ** 2 <= 1.0:
                    g2[r][c] = 'b'
    # 奶油色肚皮
    belly = ellipse(12.4, 19.0, 6.6, 4.0) & body
    paint(g2, belly, 'W')
    for (r, c) in [(20, 8), (20, 10), (21, 9), (21, 11), (20, 13), (20, 15), (21, 14)]:
        if g2[r][c] == 'W': setc(g2, r, c, 'b')
    # 侧鳍（深蓝带描边）
    fin = ellipse(19.6, 19.4, 2.8, 1.5) & body
    ring = ring_of(fin, None)
    paint(g2, fin, 'I')
    for (r, c) in ring:
        if g2[r][c] in ('W', 'B'): g2[r][c] = 'N'

    # 9) 皇冠
    crown = set()
    for r in range(3, 6):
        for c in range(12, 21):
            crown.add((r, c))
    for cx in (12, 16, 20):
        crown |= capsule(cx, 3.5, cx, 1.6, 2.2)
    ring = ring_of(crown, ('.', 'B', 'b'))
    paint(g2, crown, 'Y')
    for (r, c) in ring:
        if g2[r][c] in ('.', 'B', 'b'): g2[r][c] = 'y'
    for c in range(13, 20):
        setc(g2, 5, c, 'y')
    for (r, c, ch) in [(4, 13, 'R'), (4, 16, 'I'), (4, 19, 'R'), (2, 12, 'W'), (2, 20, 'W')]:
        setc(g2, r, c, ch)

    # 10) 表情（闭眼微笑 + 腮红）
    for (r, c) in [(13, 9), (12, 10), (12, 11), (13, 12), (13, 17), (12, 18), (12, 19), (13, 20)]:
        setc(g2, r, c, 'N')
    paint(g2, ellipse(7.4, 15.0, 1.6, 1.0), 'P')
    paint(g2, ellipse(22.2, 15.4, 1.4, 0.9), 'P')

    preview(g2, PAL_WHALE, 'tools/_p_whale.png')
    save_rows(g2, 'PATTERN_WHALE')

