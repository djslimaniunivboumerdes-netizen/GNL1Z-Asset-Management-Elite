// src/integrations/supabase/types.ts
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface Database {
  public: {
    Tables: {
      facility_assets: {
        Row: {
          asset_id: string;
          name: string;
          category: string;
          sheet_ref: string;
          height_m: number | null;
          height_source: string;
          capacity_value: number | null;
          capacity_unit: string | null;
          service_description: string | null;
          dimensions: Json;
          geometry: Json | null;
          geometry_source: string | null;
          source_properties: Json;
          integrity_status: string;
          integrity_notes: string;
          user_metadata: Json;
          created_at: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          asset_id: string;
          name: string;
          category: string;
          sheet_ref?: string;
          height_m?: number | null;
          height_source?: string;
          capacity_value?: number | null;
          capacity_unit?: string | null;
          service_description?: string | null;
          dimensions?: Json;
          geometry?: Json | null;
          geometry_source?: string | null;
          source_properties?: Json;
          integrity_status?: string;
          integrity_notes?: string;
          user_metadata?: Json;
          created_at?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          asset_id?: string;
          name?: string;
          category?: string;
          sheet_ref?: string;
          height_m?: number | null;
          height_source?: string;
          capacity_value?: number | null;
          capacity_unit?: string | null;
          service_description?: string | null;
          dimensions?: Json;
          geometry?: Json | null;
          geometry_source?: string | null;
          source_properties?: Json;
          integrity_status?: string;
          integrity_notes?: string;
          user_metadata?: Json;
          created_at?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };

      facility_inspection_notes: {
        Row: {
          id: string;
          asset_id: string;
          note: string;
          inspection_date: string | null;
          integrity_status: string | null;
          created_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          asset_id: string;
          note: string;
          inspection_date?: string | null;
          integrity_status?: string | null;
          created_by?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          asset_id?: string;
          note?: string;
          inspection_date?: string | null;
          integrity_status?: string | null;
          created_by?: string;
          created_at?: string;
        };
        Relationships: [];
      };

      equipment: {
        Row: {
          id: string;
          tag: string;
          name: string | null;
          description: string | null;
          area: string | null;
          unit: string | null;
          section: string | null;
          status: string | null;
          design_pressure: number | null;
          test_pressure_shell: number | null;
          test_pressure_tube: number | null;
          created_at: string;
          updated_at: string | null;
        };
        Insert: {
          id?: string;
          tag: string;
          name?: string | null;
          description?: string | null;
          area?: string | null;
          unit?: string | null;
          section?: string | null;
          status?: string | null;
          design_pressure?: number | null;
          test_pressure_shell?: number | null;
          test_pressure_tube?: number | null;
          created_at?: string;
          updated_at?: string | null;
        };
        Update: {
          id?: string;
          tag?: string;
          name?: string | null;
          description?: string | null;
          area?: string | null;
          unit?: string | null;
          section?: string | null;
          status?: string | null;
          design_pressure?: number | null;
          test_pressure_shell?: number | null;
          test_pressure_tube?: number | null;
          created_at?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };

      maintenance_logs: {
        Row: {
          id: string;
          equipment_id: string | null;
          tag: string | null;
          maintenance_type: string | null;
          description: string | null;
          performed_by: string | null;
          performed_at: string | null;
          created_at: string;
          technician_name: string | null;
          test_date: string | null;
          test_type: string | null;
          test_pressure_shell: number | null;
          test_pressure_tube: number | null;
          result: string | null;
          notes: string | null;
        };
        Insert: {
          id?: string;
          equipment_id?: string | null;
          tag?: string | null;
          maintenance_type?: string | null;
          description?: string | null;
          performed_by?: string | null;
          performed_at?: string | null;
          created_at?: string;
          technician_name?: string | null;
          test_date?: string | null;
          test_type?: string | null;
          test_pressure_shell?: number | null;
          test_pressure_tube?: number | null;
          result?: string | null;
          notes?: string | null;
        };
        Update: {
          id?: string;
          equipment_id?: string | null;
          tag?: string | null;
          maintenance_type?: string | null;
          description?: string | null;
          performed_by?: string | null;
          performed_at?: string | null;
          created_at?: string;
          technician_name?: string | null;
          test_date?: string | null;
          test_type?: string | null;
          test_pressure_shell?: number | null;
          test_pressure_tube?: number | null;
          result?: string | null;
          notes?: string | null;
        };
        Relationships: [];
      };

      equipment_images: {
        Row: {
          id: string;
          tag: string;
          file_path: string;
          file_name: string;
          mime_type: string | null;
          size_bytes: number | null;
          uploaded_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tag: string;
          file_path: string;
          file_name: string;
          mime_type?: string | null;
          size_bytes?: number | null;
          uploaded_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tag?: string;
          file_path?: string;
          file_name?: string;
          mime_type?: string | null;
          size_bytes?: number | null;
          uploaded_by?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };

      equipment_test_dates: {
        Row: {
          tag: string;
          last_tested: string | null;
          next_test_due: string | null;
          updated_at: string;
        };
        Insert: {
          tag: string;
          last_tested?: string | null;
          next_test_due?: string | null;
          updated_at?: string;
        };
        Update: {
          tag?: string;
          last_tested?: string | null;
          next_test_due?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };

      equipment_notes: {
        Row: {
          id: string;
          tag: string;
          notes: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          tag: string;
          notes?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          tag?: string;
          notes?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };

      alerts: {
        Row: {
          id: string;
          tag: string;
          alert_type: string;
          priority: 'HIGH' | 'MEDIUM' | 'LOW';
          message: string;
          status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
          source_log_id: string | null;
          created_at: string;
          updated_at: string | null;
        };
        Insert: {
          id?: string;
          tag: string;
          alert_type: string;
          priority: 'HIGH' | 'MEDIUM' | 'LOW';
          message: string;
          status?: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
          source_log_id?: string | null;
          created_at?: string;
          updated_at?: string | null;
        };
        Update: {
          id?: string;
          tag?: string;
          alert_type?: string;
          priority?: 'HIGH' | 'MEDIUM' | 'LOW';
          message?: string;
          status?: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
          source_log_id?: string | null;
          created_at?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };

      fast_alerts: {
        Row: {
          id: string;
          alert_type: string;
          priority: string;
          location: string;
          description: string;
          photo_url: string | null;
          status: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          alert_type: string;
          priority: string;
          location: string;
          description: string;
          photo_url?: string | null;
          status?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          alert_type?: string;
          priority?: string;
          location?: string;
          description?: string;
          photo_url?: string | null;
          status?: string;
          created_at?: string;
        };
        Relationships: [];
      };

      dcs_detected_instruments: {
        Row: {
          panel_id: string;
          tags: Json;
          model: string | null;
          detected_at: string;
        };
        Insert: {
          panel_id: string;
          tags?: Json;
          model?: string | null;
          detected_at?: string;
        };
        Update: {
          panel_id?: string;
          tags?: Json;
          model?: string | null;
          detected_at?: string;
        };
        Relationships: [];
      };

      news_cache: {
        Row: {
          id: string;
          data: Json;
          fetched_at: string;
        };
        Insert: {
          id?: string;
          data: Json;
          fetched_at?: string;
        };
        Update: {
          id?: string;
          data?: Json;
          fetched_at?: string;
        };
        Relationships: [];
      };

      ai_responses_cache: {
        Row: {
          id: string;
          prompt_hash: string;
          prompt_text: string;
          ai_response: string;
          model: string | null;
          hit_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          prompt_hash: string;
          prompt_text: string;
          ai_response: string;
          model?: string | null;
          hit_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          prompt_hash?: string;
          prompt_text?: string;
          ai_response?: string;
          model?: string | null;
          hit_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };

      profiles: {
        Row: {
          id: string;
          full_name: string | null;
          role: string | null;
          created_at: string;
        };
        Insert: {
          id: string;
          full_name?: string | null;
          role?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          full_name?: string | null;
          role?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
    };

    Views: {
      [_ in never]: never;
    };

    Functions: {
      [_ in never]: never;
    };

    Enums: {
      [_ in never]: never;
    };

    CompositeTypes: {
      [_ in never]: never;
    };
  };
}

export type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T];
export type Enums<T extends keyof Database['public']['Enums']> = Database['public']['Enums'][T];

export type Alert = Tables<'alerts'>['Row'];
export type MaintenanceLog = Tables<'maintenance_logs'>['Row'];
export type EquipmentImage = Tables<'equipment_images'>['Row'];
export type EquipmentTestDate = Tables<'equipment_test_dates'>['Row'];
export type FastAlert = Tables<'fast_alerts'>['Row'];
export type AiResponseCache = Tables<'ai_responses_cache'>['Row'];
