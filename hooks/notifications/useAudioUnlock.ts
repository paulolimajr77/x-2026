'use client'
// Destrava o som no primeiro gesto (clique, toque ou tecla) em qualquer tela da casca: sem isso o
// navegador deixa o áudio suspenso e o aviso que chega depois aparece mudo. Os ouvintes ficam
// ligados: se o navegador suspender o áudio de novo (ex.: celular com a tela bloqueada), o gesto seguinte libera.
import { useEffect } from 'react'
import { audioState, unlockAudio } from '@/lib/notifications/sounds'

// pointerdown de mouse não conta como gesto no Chrome; pointerup, click, tecla e toque contam.
const GESTURES = ['pointerdown', 'pointerup', 'click', 'keydown', 'touchend'] as const

export function useAudioUnlock(): void {
  useEffect(() => {
    const onGesture = () => {
      if (audioState() !== 'running') void unlockAudio()
    }
    GESTURES.forEach((g) => window.addEventListener(g, onGesture, true))
    return () => GESTURES.forEach((g) => window.removeEventListener(g, onGesture, true))
  }, [])
}
