; -----------------------------------------------------------------------------
; amyzs_vram.asm - AMYZ decompressor to TMS9918A VRAM
; The table is only the 15 bucket widths (15 bytes); the
; decoder computes the bases: base[0] = 1, base[j+1] = base[j] + 2^widths[j].
; HL = compressed stream, DE = destination VRAM address.
; AMY_BUFFER32 contains the address of the shared 15-byte width table.
; Match bytes are copied VRAM -> VRAM one byte at a time (as zx0_vram.asm).
; RAM: stack only. Destroys AF, AF', BC, DE, HL. IX is not used.
; -----------------------------------------------------------------------------

amyzshared_decompress:
        ld      bc, $ffff               ; last offset 1 (stored negated)
        push    bc
        ld      a, $80                  ; empty bit buffer (sentinel)

amyzs_literals:
        call    amyzs_elias               ; BC = run length
        ex      af, af'
        ld      a, e
        out     ($bf), a
        ld      a, d
        or      $40
        out     ($bf), a                ; VRAM write address
        ld      a, c
        ld      c, b
        or      a
        jr      z, amyzs_lit_pages
        inc     c
amyzs_lit_pages:
        ld      b, a
        ld      a, c
        ld      c, $be
amyzs_lit_loop:
        outi                            ; 16
        inc     de                      ; 6
        jr      nz, amyzs_lit_loop        ; 12 -> 34 T
        dec     a
        jr      nz, amyzs_lit_loop
        ex      af, af'
        call    amyzs_bit
        jr      c, amyzs_new_offset
        call    amyzs_elias               ; repeat last offset: BC = length

amyzs_copy:                               ; BC = length, [sp] = -offset
        ex      (sp), hl
        push    hl
        add     hl, de                  ; HL = VRAM source
        ex      af, af'
        set     6, d
amyzs_cpy_loop:
        push    bc
        ld      c, $bf
        out     (c), l
        out     (c), h                  ; read address
        inc     hl
        nop
        nop
        nop
        in      a, ($be)                ; 29 T after the address
        nop                             ; Let the VDP finish read-ahead.
        nop
        nop
        out     (c), e
        out     (c), d                  ; write address
        inc     de
        nop
        nop
        out     ($be), a                ; 25 T after the address
        pop     bc
        dec     bc
        ld      a, b
        or      c
        jr      nz, amyzs_cpy_loop
        res     6, d
        ex      af, af'
        pop     hl
        ex      (sp), hl                ; HL = stream, [sp] = -offset
        call    amyzs_bit
        jr      nc, amyzs_literals

amyzs_new_offset:
        pop     bc                      ; drop last offset
        ld      c, $10                  ; sentinel: 4 bits fall out through carry
amyzs_idx:
        call    amyzs_bit
        rl      c
        jr      nc, amyzs_idx            ; C = bucket index k
        inc     c
        bit     4, c
        ret     nz                      ; k = 15: end of stream
        push    de                      ; keep dest
        push    hl                      ; keep stream
        ld      hl, (AMY_BUFFER32)      ; 15 bytes: widths[j] + 1
        ld      de, $ffff               ; DE = -base[0] = -1
amyzs_base:
        ld      b, (hl)                 ; B = widths[j] + 1
        inc     hl
        dec     c
        jr      z, amyzs_base_done       ; j = k
        push    hl
        ld      hl, $ffff
        jr      amyzs_pow_next
amyzs_pow:
        add     hl, hl
amyzs_pow_next:
        djnz    amyzs_pow                ; HL = -2^widths[j]
        add     hl, de
        ex      de, hl                  ; DE = -base[j+1] = -(base[j] + 2^widths[j])
        pop     hl
        jr      amyzs_base
amyzs_base_done:
        pop     hl                      ; HL = stream
        push    de                      ; [sp] = -base[k]
        ld      de, $ffff
        jr      amyzs_val_next
amyzs_val:
        call    amyzs_bit
        ccf
        rl      e
        rl      d                       ; DE = ~extra
amyzs_val_next:
        djnz    amyzs_val                ; widths[k] bits
        ex      (sp), hl                ; HL = -base, [sp] = stream
        add     hl, de
        inc     hl                      ; HL = -base - extra = -offset
        ex      (sp), hl                ; HL = stream, [sp] = -offset
        pop     bc
        pop     de                      ; dest
        push    bc                      ; [sp] = -offset
        call    amyzs_elias
        inc     bc                      ; length = gamma + 1
        jr      amyzs_copy

; carry = next bit
amyzs_bit:
        add     a, a
        ret     nz
        ld      a, (hl)
        inc     hl
        rla
        ret

; BC = interlaced Elias gamma value
amyzs_elias:
        ld      bc, 1
amyzs_elias_loop:
        call    amyzs_bit
        ret     c
        call    amyzs_bit
        rl      c
        rl      b
        jr      amyzs_elias_loop
