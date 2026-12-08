// ============================================
// Zod Validation Schemas
// ============================================

import { z } from 'zod';

// Phone validation: optional leading "+", then digits with common separators
// (spaces, dashes, dots, parentheses). The lookahead requires 9–15 actual
// digits, so human formats like "+995 555 123 456" are accepted while junk is
// rejected. Supports Georgian (+995), Russian (+7) and international numbers.
export const phoneRegex = /^(?=(?:\D*\d){9,15}\D*$)\+?[\d\s().-]+$/;

// ============================================
// BOOKING FORM SCHEMA
// ============================================
export const bookingFormSchema = z.object({
  fullName: z
    .string()
    .min(2, 'errors.required')
    .max(100, 'Name is too long'),

  phone: z
    .string()
    .min(1, 'errors.required')
    .regex(phoneRegex, 'errors.invalidPhone'),

  petName: z
    .string()
    .min(1, 'errors.required')
    .max(50, 'Pet name is too long'),

  petBreed: z
    .string()
    .max(50, 'Breed name is too long')
    .optional()
    .or(z.literal('')),

  petAge: z
    .string()
    .optional()
    .or(z.literal('')),

  // Primary service (kept for backward compatibility with availability/stats).
  serviceType: z.enum(['hotel', 'daycare', 'grooming']),

  // Composite order: one or more selected services. serviceType mirrors the
  // first element. The form always provides a default selection.
  serviceTypes: z
    .array(z.enum(['hotel', 'daycare', 'grooming']))
    .min(1, 'errors.required'),

  // Home visits ('daycare'): visit times for each day, checked on the server
  // by checkVisitPlan (src/lib/visit-slots.ts).
  visitSlots: z
    .array(z.object({ start: z.string().max(5), end: z.string().max(5) }))
    .max(8)
    .optional(),

  paymentMethod: z.enum(['cash', 'online']),

  notes: z
    .string()
    .max(500, 'Notes are too long')
    .optional()
    .or(z.literal('')),

  startDate: z.string().min(1, 'errors.selectDates'),

  endDate: z.string().min(1, 'errors.selectDates'),

  totalPrice: z.number().min(0),
});

export type BookingFormData = z.infer<typeof bookingFormSchema>;

// ============================================
// AUTH SCHEMAS
// ============================================
export const signInSchema = z.object({
  email: z
    .string()
    .min(1, 'errors.required')
    .email('errors.invalidEmail'),
  password: z
    .string()
    .min(1, 'errors.required'),
});

export type SignInData = z.infer<typeof signInSchema>;

export const signUpSchema = z.object({
  fullName: z
    .string()
    .min(2, 'errors.required')
    .max(100),
  email: z
    .string()
    .min(1, 'errors.required')
    .email('errors.invalidEmail'),
  phone: z
    .string()
    .min(1, 'errors.required')
    .regex(phoneRegex, 'errors.invalidPhone'),
  password: z
    .string()
    .min(6, 'errors.passwordTooShort'),
  confirmPassword: z
    .string()
    .min(1, 'errors.required'),
}).refine((data) => data.password === data.confirmPassword, {
  message: 'errors.passwordMismatch',
  path: ['confirmPassword'],
});

export type SignUpData = z.infer<typeof signUpSchema>;

// ============================================
// PET SCHEMA
// ============================================
export const petSchema = z.object({
  name: z
    .string()
    .min(1, 'errors.required')
    .max(50),
  breed: z
    .string()
    .max(50)
    .optional()
    .or(z.literal('')),
  age: z
    .number()
    .min(0)
    .max(30)
    .optional(),
  notes: z
    .string()
    .max(500)
    .optional()
    .or(z.literal('')),
});

export type PetData = z.infer<typeof petSchema>;

// ============================================
// PROFILE UPDATE SCHEMA
// ============================================
export const profileUpdateSchema = z.object({
  fullName: z
    .string()
    .min(2, 'errors.required')
    .max(100),
  phone: z
    .string()
    .min(1, 'errors.required')
    .regex(phoneRegex, 'errors.invalidPhone'),
  language_pref: z.enum(['en', 'ru', 'ka']).optional(),
  telegram_username: z
    .string()
    .max(50)
    .optional()
    .or(z.literal('')),
});

export type ProfileUpdateData = z.infer<typeof profileUpdateSchema>;
