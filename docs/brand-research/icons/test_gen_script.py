import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# Dimensions in 1x space
W_1X, H_1X = 640, 100
SCALE = 4
W_4X, H_4X = W_1X * SCALE, H_1X * SCALE

# Typography parameters in 4x:
Y_TOP = 40
Y_BOT = 360
CAP_H = Y_BOT - Y_TOP # 320 px (80 in 1x)
W_V = 80 # Vertical stem width (20 in 1x)
W_H = 66 # Horizontal bar thickness (16.5 in 1x)
Y_MID = (Y_TOP + Y_BOT) // 2 # 200
Y_MID_TOP = Y_MID - W_H // 2 # 167
Y_MID_BOT = Y_MID_TOP + W_H  # 233

def draw_round_rect(draw, x0, y0, x1, y1, r, fill=255):
    """Draw a rectangle with exact corner radius r"""
    r = min(r, (x1 - x0)//2, (y1 - y0)//2)
    if r <= 0:
        draw.rectangle([(x0, y0), (x1, y1)], fill=fill)
    else:
        draw.rounded_rectangle([(x0, y0), (x1, y1)], radius=int(r), fill=fill)

def render_wordmark_mask(style_name, r_ext=20, r_int=12, r_term=33, is_bubble=False):
    """
    Renders pure mathematical 4x binary mask for A E T H E R
    with strictly uniform stem weights and calibrated radii.
    """
    mask = Image.new('L', (W_4X, H_4X), 0)
    d = ImageDraw.Draw(mask)
    
    # -------------------------------------------------------------
    # 1. LETTER A (Chevron /\)
    # Center X = 278 (width = 452)
    # -------------------------------------------------------------
    cx_a = 278
    half_w = 226
    x_l_foot = cx_a - half_w # 52
    x_r_foot = cx_a + half_w # 504
    
    # Left leg: from (cx_a, Y_TOP) down to (x_l_foot, Y_BOT)
    # Right leg: from (cx_a, Y_TOP) down to (x_r_foot, Y_BOT)
    # Draw as thick polygon with rounded joins:
    # Outer triangle: (cx_a, Y_TOP), (x_r_foot, Y_BOT), (x_l_foot, Y_BOT)
    # Inner triangle (void): (cx_a, Y_TOP + 105), (x_r_foot - W_V, Y_BOT), (x_l_foot + W_V, Y_BOT)
    # Bottom gap void: between feet
    d.polygon([
        (cx_a, Y_TOP), 
        (x_r_foot, Y_BOT), 
        (x_r_foot - W_V, Y_BOT), 
        (cx_a, Y_TOP + 115), 
        (x_l_foot + W_V, Y_BOT), 
        (x_l_foot, Y_BOT)
    ], fill=255)
    
    # -------------------------------------------------------------
    # 2. LETTER E1
    # X0 = 524, Width = 348 -> X1 = 872
    # -------------------------------------------------------------
    x0_e1 = 524
    w_e1 = 348
    x1_e1 = x0_e1 + w_e1
    
    # Spine (vertical stem)
    draw_round_rect(d, x0_e1, Y_TOP, x0_e1 + W_V, Y_BOT, r_ext)
    # Top bar
    draw_round_rect(d, x0_e1, Y_TOP, x1_e1, Y_TOP + W_H, r_term)
    # Middle bar (thickness = W_H = 66, perfectly aligned with H!)
    draw_round_rect(d, x0_e1, Y_MID_TOP, x1_e1 - 24, Y_MID_BOT, r_term)
    # Bottom bar
    draw_round_rect(d, x0_e1, Y_BOT - W_H, x1_e1, Y_BOT, r_term)
    # Re-fill the stem junction to ensure solid core
    d.rectangle([(x0_e1, Y_TOP), (x0_e1 + W_V, Y_BOT)], fill=255)

    # -------------------------------------------------------------
    # 3. LETTER T
    # X0 = 908, Width = 372 -> X1 = 1280
    # -------------------------------------------------------------
    x0_t = 908
    w_t = 372
    x1_t = x0_t + w_t
    cx_t = (x0_t + x1_t) // 2
    
    # Roof bar (thickness = W_H = 66)
    draw_round_rect(d, x0_t, Y_TOP, x1_t, Y_TOP + W_H, r_term)
    # Vertical stem (width = W_V = 80)
    draw_round_rect(d, cx_t - W_V//2, Y_TOP + W_H, cx_t + W_V//2, Y_BOT, r_ext)
    d.rectangle([(cx_t - W_V//2, Y_TOP + W_H - 10), (cx_t + W_V//2, Y_TOP + W_H + 10)], fill=255)

    # -------------------------------------------------------------
    # 4. LETTER H (With Floating Pill Bar H01)
    # X0 = 1324, Width = 356 -> X1 = 1680
    # -------------------------------------------------------------
    x0_h = 1324
    w_h = 356
    x1_h = x0_h + w_h
    
    # Left stem (width = W_V = 80)
    draw_round_rect(d, x0_h, Y_TOP, x0_h + W_V, Y_BOT, r_ext)
    # Right stem (width = W_V = 80)
    draw_round_rect(d, x1_h - W_V, Y_TOP, x1_h, Y_BOT, r_ext)
    
    # Floating Pill Bar:
    # MUST HAVE EXACT THICKNESS W_H = 66 (Identical to E and T!)
    # Gap G = 24px in 4x (6px in 1x)
    gap_h = 24
    bar_x0 = x0_h + W_V + gap_h
    bar_x1 = x1_h - W_V - gap_h
    # Pill radius = W_H / 2 = 33px (perfect semicircle cap)
    draw_round_rect(d, bar_x0, Y_MID_TOP, bar_x1, Y_MID_BOT, W_H//2)

    # -------------------------------------------------------------
    # 5. LETTER E2
    # X0 = 1740, Width = 344 -> X1 = 2084
    # -------------------------------------------------------------
    x0_e2 = 1740
    w_e2 = 344
    x1_e2 = x0_e2 + w_e2
    draw_round_rect(d, x0_e2, Y_TOP, x0_e2 + W_V, Y_BOT, r_ext)
    draw_round_rect(d, x0_e2, Y_TOP, x1_e2, Y_TOP + W_H, r_term)
    draw_round_rect(d, x0_e2, Y_MID_TOP, x1_e2 - 24, Y_MID_BOT, r_term)
    draw_round_rect(d, x0_e2, Y_BOT - W_H, x1_e2, Y_BOT, r_term)
    d.rectangle([(x0_e2, Y_TOP), (x0_e2 + W_V, Y_BOT)], fill=255)

    # -------------------------------------------------------------
    # 6. LETTER R
    # X0 = 2140, Width = 384 -> X1 = 2524
    # -------------------------------------------------------------
    x0_r = 2140
    w_r = 384
    x1_r = x0_r + w_r
    
    # Left stem (width = W_V = 80)
    # Corners are rounded with r_ext EXACTLY like E and H!
    draw_round_rect(d, x0_r, Y_TOP, x0_r + W_V, Y_BOT, r_ext)
    
    # Top horizontal bar of loop (thickness = W_H = 66)
    draw_round_rect(d, x0_r, Y_TOP, x1_r - 70, Y_TOP + W_H, r_ext)
    
    # Outer curved loop:
    # Semicircle / arc from Y_TOP to Y_MID + 30
    arc_box = [(x1_r - 180, Y_TOP), (x1_r, Y_MID + 30)]
    d.chord(arc_box, start=270, end=90, fill=255)
    
    # Inner loop counter void:
    counter_box = [(x0_r + W_V, Y_TOP + W_H), (x1_r - W_V, Y_MID - 20)]
    d.rounded_rectangle(counter_box, radius=int(r_int), fill=0)
    
    # Diagonal leg: from loop down to foot
    # Outer line: (x1_r - 10, Y_MID), (x1_r - 10, Y_BOT)
    # Width = W_V = 80
    leg_x_top = x1_r - 110
    leg_x_bot = x1_r - 20
    d.polygon([
        (leg_x_top, Y_MID - 15),
        (leg_x_bot, Y_BOT),
        (leg_x_bot - W_V, Y_BOT),
        (leg_x_top - W_V, Y_MID - 15)
    ], fill=255)
    # Leg foot rounded
    draw_round_rect(d, leg_x_bot - W_V, Y_BOT - 30, leg_x_bot, Y_BOT, r_ext)
    
    # Re-solidify connections:
    d.rectangle([(x0_r, Y_TOP), (x0_r + W_V, Y_TOP + W_H)], fill=255)

    # -------------------------------------------------------------
    # Apply unified morphological smoothing based on style
    # -------------------------------------------------------------
    if is_bubble:
        # Full bubble inflation filter: blur heavily and smooth threshold
        b_blur = mask.filter(ImageFilter.GaussianBlur(28))
        arr_b = np.array(b_blur).astype(np.float32) / 255.0
        # Sigmoid curve creating inflated tubular cross-section
        arr_b = 1.0 / (1.0 + np.exp(-14.0 * (arr_b - 0.42)))
        mask_out = Image.fromarray((arr_b * 255).astype(np.uint8))
    else:
        # Precision squircle smoothing
        b_blur = mask.filter(ImageFilter.GaussianBlur(int(r_ext * 0.6)))
        arr_b = np.array(b_blur).astype(np.float32) / 255.0
        arr_b = 1.0 / (1.0 + np.exp(-18.0 * (arr_b - 0.50)))
        mask_out = Image.fromarray((arr_b * 255).astype(np.uint8))
        
    return mask_out

print('Wordmark mask generator defined!')
