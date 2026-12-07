// ============================================
// Supabase Database Types
// ============================================

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type ServiceType = 'hotel' | 'daycare' | 'grooming';
export type PaymentMethod = 'cash' | 'online';
export type BookingStatus = 'pending' | 'confirmed' | 'rejected' | 'cancelled' | 'completed';
export type LanguageCode = 'en' | 'ru' | 'ka';

export interface Database {
  public: {
    Views: Record<string, never>;
    Enums: {
      service_type: ServiceType;
      payment_method: PaymentMethod;
      booking_status: BookingStatus;
      language_code: LanguageCode;
    };
    Tables: {
      profiles: {
        Row: {
          id: string;
          auth_user_id: string | null;
          full_name: string;
          /** NULL for OAuth sign-ups until the user adds a number (migration 019). */
          phone: string | null;
          language_pref: LanguageCode;
          telegram_username: string | null;
          telegram_user_id: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          auth_user_id?: string | null;
          full_name: string;
          phone?: string | null;
          language_pref?: LanguageCode;
          telegram_username?: string | null;
          telegram_user_id?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          auth_user_id?: string | null;
          full_name?: string;
          phone?: string | null;
          language_pref?: LanguageCode;
          telegram_username?: string | null;
          telegram_user_id?: number | null;
          updated_at?: string;
        };
      };
      pets: {
        Row: {
          id: string;
          owner_id: string;
          name: string;
          breed: string | null;
          age: number | null;
          photo_url: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          owner_id: string;
          name: string;
          breed?: string | null;
          age?: number | null;
          photo_url?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          owner_id?: string;
          name?: string;
          breed?: string | null;
          age?: number | null;
          photo_url?: string | null;
          notes?: string | null;
          updated_at?: string;
        };
      };
      bookings: {
        Row: {
          id: string;
          user_id: string;
          pet_id: string;
          start_date: string;
          end_date: string;
          service_type: ServiceType;
          payment_method: PaymentMethod;
          total_price: number;
          notes: string | null;
          status: BookingStatus;
          /** Reason shown to the client on rejection / cancellation (migration 021). */
          status_reason?: string | null;
          telegram_message_id: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          pet_id: string;
          start_date: string;
          end_date: string;
          service_type: ServiceType;
          payment_method: PaymentMethod;
          total_price: number;
          notes?: string | null;
          status?: BookingStatus;
          telegram_message_id?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          pet_id?: string;
          start_date?: string;
          end_date?: string;
          service_type?: ServiceType;
          payment_method?: PaymentMethod;
          total_price?: number;
          notes?: string | null;
          status?: BookingStatus;
          telegram_message_id?: number | null;
          updated_at?: string;
        };
      };
      telegram_threads: {
        Row: {
          telegram_user_id: number;
          thread_id: number;
          username: string | null;
          first_name: string;
          last_name: string | null;
          phone: string | null;
          profile_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          telegram_user_id: number;
          thread_id: number;
          username?: string | null;
          first_name: string;
          last_name?: string | null;
          phone?: string | null;
          profile_id?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          telegram_user_id?: number;
          thread_id?: number;
          username?: string | null;
          first_name?: string;
          last_name?: string | null;
          phone?: string | null;
          profile_id?: string | null;
          updated_at?: string;
        };
      };
    };
    Functions: {
      check_booking_availability: {
        Args: {
          p_start_date: string;
          p_end_date: string;
          p_user_id: string;
          p_exclude_booking_id?: string | null;
        };
        Returns: {
          can_book: boolean;
          reason: string;
          available_spots: number;
          user_bookings_count: number;
        }[];
      };
      get_unavailable_dates: {
        Args: {
          p_from_date: string;
          p_to_date: string;
        };
        Returns: {
          unavailable_date: string;
          booked_count: number;
        }[];
      };
    };
  };
}

// Helper types for API responses
export interface AvailabilityCheck {
  can_book: boolean;
  reason: string;
  available_spots: number;
  user_bookings_count: number;
}

export type BookingWithDetails = Database['public']['Tables']['bookings']['Row'] & {
  pet: Database['public']['Tables']['pets']['Row'];
  profile: Database['public']['Tables']['profiles']['Row'];
};
