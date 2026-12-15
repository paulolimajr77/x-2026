// Entradas da tela de conhecimento (2.12c). As mensagens são chaves de knowledge.errors. O banco
// conta caracteres (`char_length`), não unidades do JavaScript: um emoji vale um.
import { z } from 'zod'

export const NAME_MIN = 2
export const NAME_MAX = 120
export const TEXT_MAX_CHARS = 50_000
export const QUESTION_MIN = 2
export const QUESTION_MAX = 1000

const chars = (text: string) => [...text].length

export const materialNameSchema = z
  .string('invalidName')
  .trim()
  .refine((name) => chars(name) >= NAME_MIN && chars(name) <= NAME_MAX, 'invalidName')

// Só espaços não é texto. O limite vale para o texto como a pessoa o vê, sem cortar as pontas.
export const materialTextSchema = z
  .string('invalidText')
  .refine((text) => text.trim().length > 0 && chars(text) <= TEXT_MAX_CHARS, 'invalidText')

export const searchQuestionSchema = z
  .string('invalidQuestion')
  .trim()
  .refine((q) => chars(q) >= QUESTION_MIN && chars(q) <= QUESTION_MAX, 'invalidQuestion')
