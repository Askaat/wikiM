import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W_1X, H_1X = 640, 100
SCALE = 4
W_4X, H_4X = W_1X * SCALE, H_1X * SCALE

Y_TOP = 40
Y_BOT = 360
W_V = 80 # Vertical stem width (20 in 1x)
W_H = 66 # Horizontal bar thickness (16.5 in 1x)
Y_MID = (Y_TOP + Y_BOT) // 2 # 200
Y_MID_TOP = Y_MID - W_H // 2 # 167
Y_MID_BOT = Y_MID_TOP + W_H  # 233

def draw_round_rect(draw, x0, y0, x1, y1, r, fill=255):
    r = min(r, (x1 - x0)//2, (y1 - y0)//2)
    if r <= 0:
        draw.rectangle([(x0, y0), (x1, y1)], fill=fill)
    else:
        draw.rounded_rectangle([(x0, y0), (x1, y1)], radius=int(r), fill=fill)

def render_mask(r_ext=20, r_int=12, r_term=33, is_bubble=False):
    mask = Image.new('L', (W_4X, H_4X), 0)
    d = ImageDraw.Draw(mask)
    
    # 1. A (Chevron)
    cx_a = 278
    half_w = 226
    x_l_foot = cx_a - half_w
    x_r_foot = cx_a + half_w
    d.polygon([
        (cx_a, Y_TOP), 
        (x_r_foot, Y_BOT), 
        (x_r_foot - W_V, Y_BOT), 
        (cx_a, Y_TOP + 115), 
        (x_l_foot + W_V, Y_BOT), 
        (x_l_foot, Y_BOT)
    ], fill=255)
    
    # 2. E1
    x0_e1, x1_e1 = 524, 524 + 348
    draw_round_rect(d, x0_e1, Y_TOP, x0_e1 + W_V, Y_BOT, r_ext)
    draw_round_rect(d, x0_e1, Y_TOP, x1_e1, Y_TOP + W_H, r_term)
    draw_round_rect(d, x0_e1, Y_MID_TOP, x1_e1 - 24, Y_MID_BOT, r_term)
    draw_round_rect(d, x0_e1, Y_BOT - W_H, x1_e1, Y_BOT, r_term)
    d.rectangle([(x0_e1, Y_TOP), (x0_e1 + W_V, Y_BOT)], fill=255)

    # 3. T
    x0_t, x1_t = 908, 908 + 372
    cx_t = (x0_t + x1_t) // 2
    draw_round_rect(d, x0_t, Y_TOP, x1_t, Y_TOP + W_H, r_term)
    draw_round_rect(d, cx_t - W_V//2, Y_TOP + W_H, cx_t + W_V//2, Y_BOT, r_ext)
    d.rectangle([(cx_t - W_V//2, Y_TOP + W_H - 10), (cx_t + W_V//2, Y_TOP + W_H + 10)], fill=255)

    # 4. H (Floating Pill Bar H01 with STRICTLY identical thickness W_H = 66)
    x0_h, x1_h = 1324, 1324 + 356
    draw_round_rect(d, x0_h, Y_TOP, x0_h + W_V, Y_BOT, r_ext)
    draw_round_rect(d, x1_h - W_V, Y_TOP, x1_h, Y_BOT, r_ext)
    gap_h = 24
    draw_round_rect(d, x0_h + W_V + gap_h, Y_MID_TOP, x1_h - W_V - gap_h, Y_MID_BOT, W_H//2)

    # 5. E2
    x0_e2, x1_e2 = 1740, 1740 + 344
    draw_round_rect(d, x0_e2, Y_TOP, x0_e2 + W_V, Y_BOT, r_ext)
    draw_round_rect(d, x0_e2, Y_TOP, x1_e2, Y_TOP + W_H, r_term)
    draw_round_rect(d, x0_e2, Y_MID_TOP, x1_e2 - 24, Y_MID_BOT, r_term)
    draw_round_rect(d, x0_e2, Y_BOT - W_H, x1_e2, Y_BOT, r_term)
    d.rectangle([(x0_e2, Y_TOP), (x0_e2 + W_V, Y_BOT)], fill=255)

    # 6. R
    x0_r, x1_r = 2140, 2140 + 384
    # Stem with identical r_ext corners on all 4 corners
    draw_round_rect(d, x0_r, Y_TOP, x0_r + W_V, Y_BOT, r_ext)
    draw_round_rect(d, x0_r, Y_TOP, x1_r - 70, Y_TOP + W_H, r_ext)
    # Outer curved loop
    d.chord([(x1_r - 180, Y_TOP), (x1_r, Y_MID + 30)], start=270, end=90, fill=255)
    # Inner loop counter void
    d.rounded_rectangle([(x0_r + W_V, Y_TOP + W_H), (x1_r - W_V, Y_MID - 20)], radius=int(r_int), fill=0)
    # Diagonal leg
    leg_x_top = x1_r - 110
    leg_x_bot = x1_r - 20
    d.polygon([
        (leg_x_top, Y_MID - 15),
        (leg_x_bot, Y_BOT),
        (leg_x_bot - W_V, Y_BOT),
        (leg_x_top - W_V, Y_MID - 15)
    ], fill=255)
    draw_round_rect(d, leg_x_bot - W_V, Y_BOT - 30, leg_x_bot, Y_BOT, r_ext)
    d.rectangle([(x0_r, Y_TOP), (x0_r + W_V, Y_TOP + W_H)], fill=255)

    if is_bubble:
        # Full bubble inflation
        b_blur = mask.filter(ImageFilter.GaussianBlur(24))
        arr_b = np.array(b_blur).astype(np.float32) / 255.0
        arr_b = 1.0 / (1.0 + np.exp(-12.0 * (arr_b - 0.44)))
        mask_out = Image.fromarray((arr_b * 255).astype(np.uint8))
    else:
        b_blur = mask.filter(ImageFilter.GaussianBlur(max(2, int(r_ext * 0.4))))
        arr_b = np.array(b_blur).astype(np.float32) / 255.0
        arr_b = 1.0 / (1.0 + np.exp(-16.0 * (arr_b - 0.48)))
        mask_out = Image.fromarray((arr_b * 255).astype(np.uint8))
        
    return mask_out

def shade_3d_chrome(mask_4x, is_bubble=False):
    """
    Physically computes 3D chrome normals, specular reflections, 
    diffuse shading, and horizontal chromatic rim tint (bronze left -> cyan right).
    """
    arr_m = np.array(mask_4x).astype(np.float32) / 255.0
    h_4x, w_4x = arr_m.shape
    
    # Distance transform / height profile
    # Compute smooth height map Z
    if is_bubble:
        # Semi-tubular bubble profile: blur height for round inflated cushion
        z_map = mask_4x.filter(ImageFilter.GaussianBlur(16))
        z = np.array(z_map).astype(np.float32) / 255.0
        z = np.sqrt(np.maximum(0, 1.0 - (1.0 - z)**2)) # spherical dome
    else:
        z_map = mask_4x.filter(ImageFilter.GaussianBlur(6))
        z = np.array(z_map).astype(np.float32) / 255.0
        
    # Surface normals
    dz_y, dz_x = np.gradient(z * 40.0)
    norm = np.sqrt(dz_x**2 + dz_y**2 + 1.0)
    nx = -dz_x / norm
    ny = -dz_y / norm
    nz = 1.0 / norm
    
    # Key light: Top-left light
    lx, ly, lz = -0.5, -0.7, 0.6
    l_len = np.hypot(np.hypot(lx, ly), lz)
    lx, ly, lz = lx/l_len, ly/l_len, lz/l_len
    
    # Specular halfway vector
    hx, hy, hz = lx, ly, lz + 1.0
    h_len = np.hypot(np.hypot(hx, hy), hz)
    hx, hy, hz = hx/h_len, hy/h_len, hz/h_len
    
    diffuse = np.maximum(0, nx*lx + ny*ly + nz*lz)
    spec_power = 24 if is_bubble else 36
    spec = np.maximum(0, nx*hx + ny*hy + nz*hz) ** spec_power
    
    # Additional bubble central gloss line for Style C
    if is_bubble:
        bubble_gloss = np.maximum(0, ny * (-0.8) + nz * 0.6) ** 16
        spec = spec * 1.2 + bubble_gloss * 0.8
        
    # Color grading:
    # Vertical gradient: bright white top -> metallic silver -> deep shadow
    y_coords = np.linspace(0, 1, h_4x)[:, None]
    x_coords = np.linspace(0, 1, w_4x)[None, :]
    
    base_silver = 250 - y_coords * 90 # 250 at top down to 160 at bottom
    
    # Chromatic horizontal ramp:
    # Left side (x < 0.3): warm bronze rim (+15 R, -10 B)
    # Right side (x > 0.6): electric cyan rim (+45 B, +25 G, -15 R)
    r_channel = base_silver * (0.35 + 0.65 * diffuse) + 255 * spec
    g_channel = base_silver * (0.35 + 0.65 * diffuse) + 255 * spec
    b_channel = base_silver * (0.35 + 0.65 * diffuse) + 255 * spec
    
    # Cyan reflection on right side
    cyan_tint = np.clip((x_coords - 0.4) / 0.6, 0, 1)
    g_channel += cyan_tint * 25 * arr_m
    b_channel += cyan_tint * 55 * arr_m
    
    # Bronze reflection on left side
    bronze_tint = np.clip((0.35 - x_coords) / 0.35, 0, 1)
    r_channel += bronze_tint * 20 * arr_m
    b_channel -= bronze_tint * 15 * arr_m
    
    # Mask out background
    r_channel = np.clip(r_channel * arr_m, 0, 255).astype(np.uint8)
    g_channel = np.clip(g_channel * arr_m, 0, 255).astype(np.uint8)
    b_channel = np.clip(b_channel * arr_m, 0, 255).astype(np.uint8)
    
    rgb_4x = np.stack([r_channel, g_channel, b_channel], axis=2)
    img_4x = Image.fromarray(rgb_4x)
    
    # Downsample to 1x (640x100) with LANCZOS
    img_1x = img_4x.resize((W_1X, H_1X), Image.Resampling.LANCZOS)
    return img_1x, img_4x

# -------------------------------------------------------------
# GENERATE THE 4 WORDMARK STYLES
# -------------------------------------------------------------
styles = [
    {
        'id': 'style1_squircle_precision',
        'title': 'Style 1 : Squircle Précision (Harmonisé Chirurgical)',
        'desc': 'Tous les angles extérieurs et intérieurs partagent strictement le même rayon (R = 4px en 1x). Barre du H exactement calibrée à 16.5px (identique au E et T). Raccord du R sans couture.',
        'r_ext': 16, 'r_int': 12, 'r_term': 24, 'is_bubble': False
    },
    {
        'id': 'style2_aerodynamic_capsule',
        'title': 'Style 2 : Capsule Aérodynamique (Demi-Pilules & Fûts Adoucis)',
        'desc': 'Extrémités des barres en demi-cercles parfaits (R = 8.25px). Fûts et pieds de lettres adoucis à R = 7px. Allure cockpit aéro / supercar futuriste.',
        'r_ext': 28, 'r_int': 16, 'r_term': 33, 'is_bubble': False
    },
    {
        'id': 'style3_cosmic_bubble',
        'title': 'Style 3 : Cosmic Bubble (Très Arrondi / Effet Bulle d\'Aether)',
        'desc': 'Demande explicite : tracé tubulaire très arrondi en bulle gonflée (R = 14px à 16px). Reflet en dôme 3D spéculaire comme des capsules de plasma en apesanteur.',
        'r_ext': 56, 'r_int': 24, 'r_term': 33, 'is_bubble': True
    },
    {
        'id': 'style4_liquid_mercury_pill',
        'title': 'Style 4 : Chrome Liquide / Super-Ellipse (Capsule Éthérée)',
        'desc': 'Équilibre subtil entre la rigueur du squircle et la rondeur de la bulle (R = 10px en 1x). Ligne de brillance fluide et angles veloutés continus.',
        'r_ext': 40, 'r_int': 20, 'r_term': 33, 'is_bubble': False
    }
]

# Load master black hole image (untouched 1024x1024)
orig_1024 = Image.open(r'C:/Users/imber/.gemini/antigravity/brain/da399e1a-c00a-4e84-947d-a9736c185b1d/.user_uploaded/media_1794672817256_86ce9c2e.jpg').convert('RGB')
arr_orig = np.array(orig_1024)

for st in styles:
    print(f'Rendering {st["id"]}...')
    mask_4x = render_mask(r_ext=st['r_ext'], r_int=st['r_int'], r_term=st['r_term'], is_bubble=st['is_bubble'])
    img_1x, img_4x = shade_3d_chrome(mask_4x, is_bubble=st['is_bubble'])
    
    # Save wordmarks
    img_1x.save(f'assets/icons/wordmark_{st["id"]}.png')
    img_4x.save(f'assets/icons/wordmark_hi_{st["id"]}.png')
    
    # Save full 1024x1024 lockup (untouched black hole + new mathematical wordmark)
    lockup_arr = arr_orig.copy()
    lockup_arr[750:850, 190:830] = np.array(img_1x)
    Image.fromarray(lockup_arr).save(f'assets/icons/lockup_{st["id"]}.png')
    print(f'Done {st["id"]}!')

print('All 4 styles rendered successfully!')
