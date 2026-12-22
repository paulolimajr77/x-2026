'use client'
// Destrava o som no primeiro gesto (clique, toque ou tecla) em qualquer tela da casca: sem isso o
// navegador deixa o áudio suspenso e o aviso que chega depois aparece mudo.
import { useEffect } from 'react'
import { audioState, unlockAudio } from '@/lib/notifications/sounds'

const GESTURES = ['pointerdown', 'keydown', 'touchend'] as const

export function useAudioUnlock(): void {
  useEffect(() => {
    const onGesture = () => {
      void unlockAudio().then(() => {
        if (audioState() === 'running')
          GESTURES.forEach((g) => window.removeEventListener(g, onGesture, true))
      })
    }
    GESTURES.forEach((g) => window.addEventListener(g, onGesture, true))
    return () => GESTURES.forEach((g) => window.removeEventListener(g, onGesture, true))
  }, [])
}
