// The fast MUTE POINT DDA and Graphics II tile setup, with relocatable
// page tables and no game, object, voice or display scheduling code.
export const RAYCAST_CORE_ASM = `
AMY_RAY_CAST:
    ld a,(AMY_RAY_HEADING)
    ld l,a
    ld h,0
    add hl,hl
    add hl,hl
    ld de,941
    add hl,de
    ld a,l
    ld (AMY_RAY_ANGIDX),a
    ld a,h
    and 3
    ld (AMY_RAY_QUAD),a
    ld hl,AMY_RAY_COLOFF
    ld (AMY_RAY_OFFPTR),hl
    ld hl,AMY_RAY_COLUMNS
    ld (AMY_RAY_COLPTR),hl
    ld a,13
    ld (AMY_RAY_NEGLO),a
    ld hl,(AMY_RAY_PX)
    ld a,l
    ld (AMY_RAY_FXN),a
    cpl
    ld (AMY_RAY_FXP),a
    ld a,h
    ld (AMY_RAY_MAPPOS0),a
    ld hl,(AMY_RAY_PY)
    ld a,l
    ld (AMY_RAY_FYN),a
    cpl
    ld (AMY_RAY_FYP),a
    ld a,h
    ld hl,AMY_RAY_MAP_PAGE
    add a,(hl)
    ld (AMY_RAY_MAPPOS0+1),a
AMY_RAY_RayDisp:
    ld a,(AMY_RAY_QUAD)
    or a
    jp z,AMY_RAY_RayH0
    dec a
    jp z,AMY_RAY_RayH1
    dec a
    jp z,AMY_RAY_RayH2
    jp AMY_RAY_RayH3
AMY_RAY_RayH0:
    ld a,(AMY_RAY_ANGIDX)
    ld l,a
    ld h,AMY_RAY_SIN_PAGE
    ld e,(hl)
    ld h,AMY_RAY_COS_PAGE
    ld c,(hl)
    ld a,(AMY_RAY_FYP)
    ld b,a
    add a,c
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    adc a,0
    ld h,a
    ld d,(hl)
    ld a,b
    sub c
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    sbc a,0
    ld h,a
    ld a,d
    sub (hl)
    ld (AMY_RAY_V0TMP),a
    ld a,c
    neg
    ld c,a
    ld ix,(AMY_RAY_MAPPOS0)
    ld a,(AMY_RAY_FXP)
    ld b,a
    add a,e
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    adc a,0
    ld h,a
    ld d,(hl)
    ld a,b
    sub e
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    sbc a,0
    ld h,a
    ld a,d
    sub (hl)
    ld hl,AMY_RAY_V0TMP
    sub (hl)
    ld l,a
    sbc a,a
    ld h,a
    ld d,0
    ld b,$FF
    jp nc,AMY_RAY_TrY0
    jp AMY_RAY_DX0_1
AMY_RAY_DX0_1:
    add hl,de
    inc ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX0_1
    jp c,AMY_RAY_DY0_2
AMY_RAY_DX0_2:
    add hl,de
    inc ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX0_2
    jp c,AMY_RAY_DY0_3
AMY_RAY_DX0_3:
    add hl,de
    inc ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX0_3
    jp c,AMY_RAY_DY0_4
AMY_RAY_DX0_4:
    add hl,de
    inc ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX0_4
    jp c,AMY_RAY_TrY0
    jp AMY_RAY_DX0_1
AMY_RAY_TrX0: jp AMY_RAY_DX0_1
AMY_RAY_DY0_1:
    add hl,bc
    inc ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY0_1
    jp nc,AMY_RAY_DX0_2
AMY_RAY_DY0_2:
    add hl,bc
    inc ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY0_2
    jp nc,AMY_RAY_DX0_3
AMY_RAY_DY0_3:
    add hl,bc
    inc ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY0_3
    jp nc,AMY_RAY_DX0_4
AMY_RAY_DY0_4:
    add hl,bc
    inc ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY0_4
    jp nc,AMY_RAY_TrX0
    jp AMY_RAY_DY0_1
AMY_RAY_TrY0: jp AMY_RAY_DY0_1
AMY_RAY_RayH1:
    ld a,(AMY_RAY_ANGIDX)
    ld l,a
    ld h,AMY_RAY_COS_PAGE
    ld e,(hl)
    ld h,AMY_RAY_SIN_PAGE
    ld c,(hl)
    ld a,(AMY_RAY_FYP)
    ld b,a
    add a,c
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    adc a,0
    ld h,a
    ld d,(hl)
    ld a,b
    sub c
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    sbc a,0
    ld h,a
    ld a,d
    sub (hl)
    ld (AMY_RAY_V0TMP),a
    ld a,c
    neg
    ld c,a
    ld ix,(AMY_RAY_MAPPOS0)
    ld a,(AMY_RAY_FXN)
    ld b,a
    add a,e
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    adc a,0
    ld h,a
    ld d,(hl)
    ld a,b
    sub e
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    sbc a,0
    ld h,a
    ld a,d
    sub (hl)
    ld hl,AMY_RAY_V0TMP
    sub (hl)
    ld l,a
    sbc a,a
    ld h,a
    ld d,0
    ld b,$FF
    jp nc,AMY_RAY_TrY1
    jp AMY_RAY_DX1_1
AMY_RAY_DX1_1:
    add hl,de
    dec ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX1_1
    jp c,AMY_RAY_DY1_2
AMY_RAY_DX1_2:
    add hl,de
    dec ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX1_2
    jp c,AMY_RAY_DY1_3
AMY_RAY_DX1_3:
    add hl,de
    dec ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX1_3
    jp c,AMY_RAY_DY1_4
AMY_RAY_DX1_4:
    add hl,de
    dec ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX1_4
    jp c,AMY_RAY_TrY1
    jp AMY_RAY_DX1_1
AMY_RAY_TrX1: jp AMY_RAY_DX1_1
AMY_RAY_DY1_1:
    add hl,bc
    inc ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY1_1
    jp nc,AMY_RAY_DX1_2
AMY_RAY_DY1_2:
    add hl,bc
    inc ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY1_2
    jp nc,AMY_RAY_DX1_3
AMY_RAY_DY1_3:
    add hl,bc
    inc ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY1_3
    jp nc,AMY_RAY_DX1_4
AMY_RAY_DY1_4:
    add hl,bc
    inc ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY1_4
    jp nc,AMY_RAY_TrX1
    jp AMY_RAY_DY1_1
AMY_RAY_TrY1: jp AMY_RAY_DY1_1
AMY_RAY_RayH2:
    ld a,(AMY_RAY_ANGIDX)
    ld l,a
    ld h,AMY_RAY_SIN_PAGE
    ld e,(hl)
    ld h,AMY_RAY_COS_PAGE
    ld c,(hl)
    ld a,(AMY_RAY_FYN)
    ld b,a
    add a,c
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    adc a,0
    ld h,a
    ld d,(hl)
    ld a,b
    sub c
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    sbc a,0
    ld h,a
    ld a,d
    sub (hl)
    ld (AMY_RAY_V0TMP),a
    ld a,c
    neg
    ld c,a
    ld ix,(AMY_RAY_MAPPOS0)
    ld a,(AMY_RAY_FXN)
    ld b,a
    add a,e
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    adc a,0
    ld h,a
    ld d,(hl)
    ld a,b
    sub e
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    sbc a,0
    ld h,a
    ld a,d
    sub (hl)
    ld hl,AMY_RAY_V0TMP
    sub (hl)
    ld l,a
    sbc a,a
    ld h,a
    ld d,0
    ld b,$FF
    jp nc,AMY_RAY_TrY2
    jp AMY_RAY_DX2_1
AMY_RAY_DX2_1:
    add hl,de
    dec ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX2_1
    jp c,AMY_RAY_DY2_2
AMY_RAY_DX2_2:
    add hl,de
    dec ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX2_2
    jp c,AMY_RAY_DY2_3
AMY_RAY_DX2_3:
    add hl,de
    dec ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX2_3
    jp c,AMY_RAY_DY2_4
AMY_RAY_DX2_4:
    add hl,de
    dec ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX2_4
    jp c,AMY_RAY_TrY2
    jp AMY_RAY_DX2_1
AMY_RAY_TrX2: jp AMY_RAY_DX2_1
AMY_RAY_DY2_1:
    add hl,bc
    dec ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY2_1
    jp nc,AMY_RAY_DX2_2
AMY_RAY_DY2_2:
    add hl,bc
    dec ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY2_2
    jp nc,AMY_RAY_DX2_3
AMY_RAY_DY2_3:
    add hl,bc
    dec ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY2_3
    jp nc,AMY_RAY_DX2_4
AMY_RAY_DY2_4:
    add hl,bc
    dec ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY2_4
    jp nc,AMY_RAY_TrX2
    jp AMY_RAY_DY2_1
AMY_RAY_TrY2: jp AMY_RAY_DY2_1
AMY_RAY_RayH3:
    ld a,(AMY_RAY_ANGIDX)
    ld l,a
    ld h,AMY_RAY_COS_PAGE
    ld e,(hl)
    ld h,AMY_RAY_SIN_PAGE
    ld c,(hl)
    ld a,(AMY_RAY_FYN)
    ld b,a
    add a,c
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    adc a,0
    ld h,a
    ld d,(hl)
    ld a,b
    sub c
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    sbc a,0
    ld h,a
    ld a,d
    sub (hl)
    ld (AMY_RAY_V0TMP),a
    ld a,c
    neg
    ld c,a
    ld ix,(AMY_RAY_MAPPOS0)
    ld a,(AMY_RAY_FXP)
    ld b,a
    add a,e
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    adc a,0
    ld h,a
    ld d,(hl)
    ld a,b
    sub e
    ld l,a
    ld a,AMY_RAY_FH0_PAGE
    sbc a,0
    ld h,a
    ld a,d
    sub (hl)
    ld hl,AMY_RAY_V0TMP
    sub (hl)
    ld l,a
    sbc a,a
    ld h,a
    ld d,0
    ld b,$FF
    jp nc,AMY_RAY_TrY3
    jp AMY_RAY_DX3_1
AMY_RAY_DX3_1:
    add hl,de
    inc ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX3_1
    jp c,AMY_RAY_DY3_2
AMY_RAY_DX3_2:
    add hl,de
    inc ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX3_2
    jp c,AMY_RAY_DY3_3
AMY_RAY_DX3_3:
    add hl,de
    inc ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX3_3
    jp c,AMY_RAY_DY3_4
AMY_RAY_DX3_4:
    add hl,de
    inc ixl
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StX3_4
    jp c,AMY_RAY_TrY3
    jp AMY_RAY_DX3_1
AMY_RAY_TrX3: jp AMY_RAY_DX3_1
AMY_RAY_DY3_1:
    add hl,bc
    dec ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY3_1
    jp nc,AMY_RAY_DX3_2
AMY_RAY_DY3_2:
    add hl,bc
    dec ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY3_2
    jp nc,AMY_RAY_DX3_3
AMY_RAY_DY3_3:
    add hl,bc
    dec ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY3_3
    jp nc,AMY_RAY_DX3_4
AMY_RAY_DY3_4:
    add hl,bc
    dec ixh
    ld a,(ix+0)
    inc a
    jp nz,AMY_RAY_StY3_4
    jp nc,AMY_RAY_TrX3
    jp AMY_RAY_DY3_1
AMY_RAY_TrY3: jp AMY_RAY_DY3_1
AMY_RAY_StX0_1:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX0_2:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX0_3:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX0_4:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StY0_1:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY0_2:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY0_3:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY0_4:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StX1_1:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX1_2:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX1_3:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX1_4:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StY1_1:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY1_2:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY1_3:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY1_4:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StX2_1:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX2_2:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX2_3:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX2_4:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StY2_1:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY2_2:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY2_3:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY2_4:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StX3_1:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX3_2:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX3_3:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StX3_4:
    ld b,AMY_RAY_TSLO_PAGE
    jp AMY_RAY_HitX
AMY_RAY_StY3_1:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY3_2:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY3_3:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_StY3_4:
    ld b,AMY_RAY_TCLO_PAGE
    jp AMY_RAY_HitY
AMY_RAY_HitX:
    dec a
    add a,a
    add a,a
    add a,32
    ld (AMY_RAY_TYPEX4),a
    ld a,ixl
    ld hl,AMY_RAY_MAPPOS0
    sub (hl)
    jp nc,IfT19
    neg
    dec a
    ld d,a
    ld a,(AMY_RAY_FXN)
    ld e,a
    jp IfE20
IfT19:
    dec a
    ld d,a
    ld a,(AMY_RAY_FXP)
    ld e,a
IfE20:
    ld a,d
    or a
    jp z,AMY_RAY_Lg0X
    cp 4
    jp c,AMY_RAY_Lg2X
    cp 16
    jp c,AMY_RAY_Lg4X
    ld a,e
    and $C0
    or d
    rlca
    rlca
    ld hl,400
    jp AMY_RAY_LgJX
AMY_RAY_Lg4X:
    ld a,e
    and $F0
    or d
    rrca
    rrca
    rrca
    rrca
    ld hl,272
    jp AMY_RAY_LgJX
AMY_RAY_Lg2X:
    rrca
    rrca
    ld h,a
    ld a,e
    rrca
    rrca
    and $3F
    or h
    ld hl,144
    jp AMY_RAY_LgJX
AMY_RAY_Lg0X:
    ld a,e
    ld hl,16
AMY_RAY_LgJX:
    ld c,a
    ld a,(AMY_RAY_NEGLO)
    ld e,a
    ld a,l
    sub e
    ld l,a
    ex de,hl
    ld h,AMY_RAY_LOGLO_PAGE
    ld l,c
    ld a,(hl)
    inc h
    ld h,(hl)
    ld l,a
    add hl,de
    ex de,hl
    ld a,(AMY_RAY_ANGIDX)
    ld l,a
    ld h,b
    ld a,(hl)
    inc h
    ld h,(hl)
    ld l,a
    or a
    sbc hl,de
    ld a,h
    cp 2
    jp c,AMY_RAY_HFarX
    cp 4
    jp nc,AMY_RAY_HNearX
    ld a,h
    rra
    ld a,l
    rra
    ld b,a
    ld a,h
    and 1
    add a,AMY_RAY_EXP0_PAGE
    ld h,a
    ld a,(hl)
    jp AMY_RAY_HJX
AMY_RAY_HNearX:
    ld a,80
    ld b,255
    jp AMY_RAY_HJX
AMY_RAY_HFarX:
    ld a,1
    ld b,0
AMY_RAY_HJX:
    ld c,a
    add a,32
    ld l,a
    ld h,AMY_RAY_SHADE_PAGE
    ld a,(hl)
    ld hl,AMY_RAY_TYPEX4
    add a,(hl)
    ld l,a
    ld h,AMY_RAY_COLTAB_PAGE
    ld d,(hl)
    ld hl,(AMY_RAY_COLPTR)
    ld (hl),c
    inc l
    ld (hl),d
    inc l
    ld (AMY_RAY_COLPTR),hl
    jp AMY_RAY_RayNext
AMY_RAY_HitY:
    dec a
    add a,a
    add a,a
    add a,32
    ld (AMY_RAY_TYPEX4),a
    ld a,ixh
    ld hl,AMY_RAY_MAPPOS0+1
    sub (hl)
    jp nc,IfT21
    neg
    dec a
    ld d,a
    ld a,(AMY_RAY_FYN)
    ld e,a
    jp IfE22
IfT21:
    dec a
    ld d,a
    ld a,(AMY_RAY_FYP)
    ld e,a
IfE22:
    ld a,d
    or a
    jp z,AMY_RAY_Lg0Y
    cp 4
    jp c,AMY_RAY_Lg2Y
    cp 16
    jp c,AMY_RAY_Lg4Y
    ld a,e
    and $C0
    or d
    rlca
    rlca
    ld hl,400
    jp AMY_RAY_LgJY
AMY_RAY_Lg4Y:
    ld a,e
    and $F0
    or d
    rrca
    rrca
    rrca
    rrca
    ld hl,272
    jp AMY_RAY_LgJY
AMY_RAY_Lg2Y:
    rrca
    rrca
    ld h,a
    ld a,e
    rrca
    rrca
    and $3F
    or h
    ld hl,144
    jp AMY_RAY_LgJY
AMY_RAY_Lg0Y:
    ld a,e
    ld hl,16
AMY_RAY_LgJY:
    ld c,a
    ld a,(AMY_RAY_NEGLO)
    ld e,a
    ld a,l
    sub e
    ld l,a
    ex de,hl
    ld h,AMY_RAY_LOGLO_PAGE
    ld l,c
    ld a,(hl)
    inc h
    ld h,(hl)
    ld l,a
    add hl,de
    ex de,hl
    ld a,(AMY_RAY_ANGIDX)
    ld l,a
    ld h,b
    ld a,(hl)
    inc h
    ld h,(hl)
    ld l,a
    or a
    sbc hl,de
    ld a,h
    cp 2
    jp c,AMY_RAY_HFarY
    cp 4
    jp nc,AMY_RAY_HNearY
    ld a,h
    rra
    ld a,l
    rra
    ld b,a
    ld a,h
    and 1
    add a,AMY_RAY_EXP0_PAGE
    ld h,a
    ld a,(hl)
    jp AMY_RAY_HJY
AMY_RAY_HNearY:
    ld a,80
    ld b,255
    jp AMY_RAY_HJY
AMY_RAY_HFarY:
    ld a,1
    ld b,0
AMY_RAY_HJY:
    ld c,a
    add a,128
    ld l,a
    ld h,AMY_RAY_SHADE_PAGE
    ld a,(hl)
    ld hl,AMY_RAY_TYPEX4
    add a,(hl)
    ld l,a
    ld h,AMY_RAY_COLTAB_PAGE
    ld d,(hl)
    ld hl,(AMY_RAY_COLPTR)
    ld (hl),c
    inc l
    ld (hl),d
    inc l
    ld (AMY_RAY_COLPTR),hl
    jp AMY_RAY_RayNext
AMY_RAY_RayNext:
    ld a,l
    cp AMY_RAY_COL_END
    jp z,AMY_RAY_RaysDone
    ld hl,(AMY_RAY_OFFPTR)
    ld a,(AMY_RAY_ANGIDX)
    add a,(hl)
    ld (AMY_RAY_ANGIDX),a
    inc hl
    ld a,(hl)
    ld (AMY_RAY_NEGLO),a
    inc hl
    ld (AMY_RAY_OFFPTR),hl
    ld a,(AMY_RAY_QUAD)
    adc a,0
    and 3
    ld (AMY_RAY_QUAD),a
    jp AMY_RAY_RayDisp
AMY_RAY_RaysDone:
    ret
`;

export const RAYCAST_ART_ASM = `
AMY_RAY_INIT_ART:
    ld c,1
AMY_RAY_GIC:
    ld b,0
AMY_RAY_GIK:
    ; top set, thirds 0 and 1
    ld a,c
    add a,a
    add a,a
    add a,a
    add a,a
    add a,b
    ld l,a
    ld h,0
    add hl,hl
    add hl,hl
    add hl,hl
    push hl
    ld de,AMY_RAY_GILOW
    ld a,b
    call AMY_RAY_GIMASK
    ld de,AMY_RAY_GICEIL0
    call AMY_RAY_GITILE
    pop hl
    ld de,$0800
    add hl,de
    push hl
    ld de,AMY_RAY_GICEIL1
    call AMY_RAY_GITILE
    pop hl
    ; bottom set third 1 (k 1..7): 8 codes further
    ld a,b
    or a
    jr z,AMY_RAY_GISKIP
    cp 8
    jr z,AMY_RAY_GISKIP
    ld de,64
    add hl,de
    ld de,AMY_RAY_GIHIGH
    ld a,b
    call AMY_RAY_GIMASK
    ld de,AMY_RAY_GIFLOOR1
    call AMY_RAY_GITILE
AMY_RAY_GISKIP:
    ; bottom set third 2 (k 0..7; 0 = full)
    ld a,b
    cp 8
    jr z,AMY_RAY_GINO2
    ld a,c
    add a,a
    add a,a
    add a,a
    add a,b
    ld l,a
    ld h,0
    add hl,hl
    add hl,hl
    add hl,hl
    ld de,$1400
    add hl,de
    ld de,AMY_RAY_GIHIGH
    ld a,b
    or a
    jr nz,AMY_RAY_GIM2
    ld a,8
AMY_RAY_GIM2:
    call AMY_RAY_GIMASK
    ld de,AMY_RAY_GIFLOOR2
    call AMY_RAY_GITILE
AMY_RAY_GINO2:
    inc b
    ld a,b
    cp 9
    jp nz,AMY_RAY_GIK
    inc c
    ld a,c
    cp 16
    jp nz,AMY_RAY_GIC
    ; plain ceiling (code 0, thirds 0 and 1), floor (code 1 third 1, code 128 third 2)
    xor a
    ld (AMY_RAY_TMP),a
    ld c,0
    ld hl,$0000
    ld de,AMY_RAY_GICEIL0
    call AMY_RAY_GITILE
    ld hl,$0800
    ld de,AMY_RAY_GICEIL1
    call AMY_RAY_GITILE
    ld hl,$0808
    ld de,AMY_RAY_GIFLOOR1
    call AMY_RAY_GITILE
    ld hl,$1400
    ld de,AMY_RAY_GIFLOOR2
    call AMY_RAY_GITILE
    ret
; A = k, DE = mask table -> (AMY_RAY_TMP) = row mask (bit 7 = top line)
AMY_RAY_GIMASK:
    add a,e
    ld e,a
    jr nc,AMY_RAY_GIMK
    inc d
AMY_RAY_GIMK:
    ld a,(de)
    ld (AMY_RAY_TMP),a
    ret
; HL = pattern address of the tile, DE = 8 background colours, C = colour index, (AMY_RAY_TMP) = row mask
AMY_RAY_GITILE:
    push bc
    push hl
    call AMY_RAY_GIADDR
    ld a,(AMY_RAY_TMP)
    ld b,8
AMY_RAY_GIT1:
    rlca
    ld h,a
    sbc a,a
    out ($BE),a
    ld a,h
    djnz AMY_RAY_GIT1
    pop hl
    ld a,h
    add a,$20
    ld h,a
    call AMY_RAY_GIADDR
    ; colour pair of C
    ld a,c
    add a,a
    ld l,a
    ld h,0
    ld bc,AMY_RAY_GIPAIRS
    add hl,bc
    ld b,4
AMY_RAY_GIT2:
    ld a,(hl)
    add a,a
    add a,a
    add a,a
    add a,a
    ex de,hl
    or (hl)
    inc hl
    ex de,hl
    out ($BE),a
    inc hl
    ld a,(hl)
    add a,a
    add a,a
    add a,a
    add a,a
    ex de,hl
    or (hl)
    inc hl
    ex de,hl
    out ($BE),a
    dec hl
    djnz AMY_RAY_GIT2
    pop bc
    ret
AMY_RAY_GIADDR:
    ld a,l
    out ($BF),a
    ld a,h
    or $40
    out ($BF),a
    ret
AMY_RAY_GILOW:
    db 0,1,3,7,15,31,63,127,255
AMY_RAY_GIHIGH:
    db 0,128,192,224,240,248,252,254,255
`;
