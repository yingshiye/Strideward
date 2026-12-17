// Hand-written to match supabase/migrations/20250716233050_create_applications.sql and
// supabase/migrations/20260723090546_create_resume_builder.sql.
// Replace with `npx supabase gen types typescript --local > src/types/supabase.ts`
// once a local Supabase stack (Docker) is available.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type ApplicationStatus =
  | "wishlist"
  | "applied"
  | "oa"
  | "interview"
  | "offer"
  | "rejected";

// ─── Referrals domain enums ─────────────────────────────────────────────────
// Mirrors the check constraints in supabase/migrations/20261205090000_create_referrals.sql.

export type ReferralRelationship = "alumni" | "coworker" | "friend" | "recruiter" | "hiring_manager" | "cold";
export type ReferralStage =
  | "planned"
  | "request_sent"
  | "connected"
  | "asked"
  | "replied"
  | "referred"
  | "declined"
  | "no_reply"
  | "closed";
export type ReferralMethod = "portal" | "link" | "name_on_form";
export type ReferralNextActionKind = "check_accept" | "follow_up" | "suggest_no_reply" | "thank_you";
export type ReferralMessageKind = "connection_note" | "ask" | "follow_up" | "thank_you";
export type ReferralChannel = "connection_note" | "message" | "inmail" | "email";
export type ReferralMessageSource = "template" | "ai" | "manual";
export type EmbeddingSourceType = "resume_bullet" | "sent_message";
export type StyleRuleStatus = "suggested" | "on" | "off";
export type AgentRunStatus = "running" | "done" | "failed";
export type AiCallOutcome = "ok" | "rate_limited" | "overloaded" | "timeout" | "network" | "bad_output" | "http_error";

// ─── Resume Builder domain enums ────────────────────────────────────────────

export type LayoutKind = "entry" | "education" | "skills";
export type TargetLength = "one_page" | "two_pages" | "no_limit";
export type VersionType = "manual" | "exported" | "submitted";

// ─── Resume Builder JSONB domain shapes ─────────────────────────────────────
// These are narrower than `Json` for the specific columns that hold them.
// Validated by src/lib/resume/validate.ts before ever reaching the database.

export type EducationData = {
  degree?: string;
  field_of_study?: string;
  minor?: string;
  gpa?: string;
  honors?: string[];
  coursework?: string[];
  details?: string[];
};

export type SkillsData = {
  categories: { label: string; items: string[] }[];
};

export type CustomLinks = {
  links: { label: string; url: string }[];
};

export type LineSpacing = "compact" | "standard" | "comfortable";
export type BlockSpacing = "tight" | "standard" | "wide";
export type DateFormat = "MMMM YYYY" | "MMM YYYY" | "MM YYYY" | "MM/YYYY" | "YYYY";

export type BodyFontSizePt = 9.5 | 10 | 10.5 | 11 | 11.5 | 12;
export type NameFontSizePt = 16 | 18 | 20 | 22 | 24;
export type HeadingFontSizePt = 10 | 11 | 12 | 13 | 14;
export type MarginIn = 0.4 | 0.5 | 0.6 | 0.7 | 0.75 | 1;

// Canonical (post-normalization) style settings. The DB stores a free-form
// validated JSON object; `normalizeStyleSettings` fills every key with a
// default, so the in-memory shape is fully required. No font-family field.
export type StyleSettings = {
  body_font_size_pt: BodyFontSizePt;
  name_font_size_pt: NameFontSizePt;
  heading_font_size_pt: HeadingFontSizePt;
  margin_in: MarginIn;
  line_spacing: LineSpacing;
  section_spacing: BlockSpacing;
  bullet_spacing: BlockSpacing;
  date_format: DateFormat;
};

export type Database = {
  public: {
    Tables: {
      agent_runs: {
        Row: {
          id: string;
          user_id: string;
          status: AgentRunStatus;
          use_style: boolean;
          use_search: boolean;
          result: Json | null;
          error_code: string | null;
          created_at: string;
          finished_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          status?: AgentRunStatus;
          use_style?: boolean;
          use_search?: boolean;
          result?: Json | null;
          error_code?: string | null;
          created_at?: string;
          finished_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          status?: AgentRunStatus;
          use_style?: boolean;
          use_search?: boolean;
          result?: Json | null;
          error_code?: string | null;
          created_at?: string;
          finished_at?: string | null;
        };
        Relationships: [];
      };
      account_activation: {
        Row: {
          user_id: string;
          activated_at: string;
          invited_by: string | null;
          invite_quota: number;
        };
        Insert: {
          user_id: string;
          activated_at?: string;
          invited_by?: string | null;
          invite_quota?: number;
        };
        Update: {
          user_id?: string;
          activated_at?: string;
          invited_by?: string | null;
          invite_quota?: number;
        };
        Relationships: [];
      };
      invite_codes: {
        Row: {
          id: string;
          code: string;
          created_by: string;
          created_at: string;
          used_by: string | null;
          used_at: string | null;
          revoked_at: string | null;
        };
        Insert: {
          id?: string;
          code: string;
          created_by: string;
          created_at?: string;
          used_by?: string | null;
          used_at?: string | null;
          revoked_at?: string | null;
        };
        Update: {
          id?: string;
          code?: string;
          created_by?: string;
          created_at?: string;
          used_by?: string | null;
          used_at?: string | null;
          revoked_at?: string | null;
        };
        Relationships: [];
      };
      invite_attempts: {
        Row: {
          id: string;
          user_id: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      ai_budget_policy: {
        Row: {
          feature: string;
          cost: number;
          per_minute: number;
          per_day: number;
        };
        Insert: {
          feature: string;
          cost: number;
          per_minute: number;
          per_day: number;
        };
        Update: {
          feature?: string;
          cost?: number;
          per_minute?: number;
          per_day?: number;
        };
        Relationships: [];
      };
      ai_budget_settings: {
        Row: {
          id: boolean;
          user_daily_budget: number;
          global_daily_budget: number;
          new_user_days: number;
        };
        Insert: {
          id?: boolean;
          user_daily_budget: number;
          global_daily_budget: number;
          new_user_days: number;
        };
        Update: {
          id?: boolean;
          user_daily_budget?: number;
          global_daily_budget?: number;
          new_user_days?: number;
        };
        Relationships: [];
      };
      ai_calls: {
        Row: {
          id: string;
          user_id: string;
          feature: string;
          model: string;
          outcome: AiCallOutcome;
          http_status: number | null;
          latency_ms: number;
          prompt_tokens: number | null;
          output_tokens: number | null;
          thinking_tokens: number | null;
          total_tokens: number | null;
          prompt_chars: number;
          finish_reason: string | null;
          request_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          feature: string;
          model: string;
          outcome: AiCallOutcome;
          http_status?: number | null;
          latency_ms: number;
          prompt_tokens?: number | null;
          output_tokens?: number | null;
          thinking_tokens?: number | null;
          total_tokens?: number | null;
          prompt_chars: number;
          finish_reason?: string | null;
          request_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          feature?: string;
          model?: string;
          outcome?: AiCallOutcome;
          http_status?: number | null;
          latency_ms?: number;
          prompt_tokens?: number | null;
          output_tokens?: number | null;
          thinking_tokens?: number | null;
          total_tokens?: number | null;
          prompt_chars?: number;
          finish_reason?: string | null;
          request_id?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      ai_usage: {
        Row: {
          id: string;
          user_id: string;
          feature: string;
          cost: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          feature: string;
          cost: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          feature?: string;
          cost?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      applications: {
        Row: {
          id: string;
          user_id: string;
          company: string;
          role: string;
          status: ApplicationStatus;
          location: string | null;
          job_url: string | null;
          notes: string | null;
          applied_date: string | null;
          // Referrals: the saved job description and job ID of a target role.
          job_description: string | null;
          job_ref: string | null;
          // Step 3: the immutable resume version submitted with this
          // application. Writable only through set_application_resume_version
          // — a database trigger rejects any other write to this column.
          submitted_resume_version_id: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          company: string;
          role: string;
          status?: ApplicationStatus;
          location?: string | null;
          job_url?: string | null;
          notes?: string | null;
          applied_date?: string | null;
          job_description?: string | null;
          job_ref?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          company?: string;
          role?: string;
          status?: ApplicationStatus;
          location?: string | null;
          job_url?: string | null;
          notes?: string | null;
          applied_date?: string | null;
          job_description?: string | null;
          job_ref?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      embeddings: {
        Row: {
          id: string;
          user_id: string;
          source_type: EmbeddingSourceType;
          source_id: string;
          model: string;
          content_hash: string;
          /** pgvector's text form, e.g. "[0.1,0.2,…]" (768 numbers). */
          embedding: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          source_type: EmbeddingSourceType;
          source_id: string;
          model: string;
          content_hash: string;
          embedding: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          source_type?: EmbeddingSourceType;
          source_id?: string;
          model?: string;
          content_hash?: string;
          embedding?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      events: {
        Row: {
          id: string;
          user_id: string;
          application_id: string;
          title: string;
          event_type: string | null;
          event_date: string;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          application_id: string;
          title: string;
          event_type?: string | null;
          event_date: string;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          application_id?: string;
          title?: string;
          event_type?: string | null;
          event_date?: string;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      // TODO: regenerate with supabase gen types once Docker is available
      url_snapshots: {
        Row: {
          id: string;
          url: string;
          content_hash: string | null;
          last_checked: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          url: string;
          content_hash?: string | null;
          last_checked?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          url?: string;
          content_hash?: string | null;
          last_checked?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      user_watchlist: {
        Row: {
          id: string;
          user_id: string;
          url: string;
          company: string;
          has_changes: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          url: string;
          company: string;
          has_changes?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          url?: string;
          company?: string;
          has_changes?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      application_status_history: {
        Row: {
          id: number;
          application_id: string;
          user_id: string;
          status: ApplicationStatus;
          changed_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      prep_shares: {
        Row: {
          user_id: string;
          token: string;
          display_name: string | null;
          include_prep: boolean;
          include_journey: boolean;
          include_momentum: boolean;
          created_at: string;
        };
        Insert: {
          include_prep?: boolean;
          include_journey?: boolean;
          include_momentum?: boolean;
          user_id: string;
          token?: string;
          display_name?: string | null;
          created_at?: string;
        };
        Update: {
          include_prep?: boolean;
          include_journey?: boolean;
          include_momentum?: boolean;
          user_id?: string;
          token?: string;
          display_name?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      study_task_progress: {
        Row: {
          user_id: string;
          task_id: string;
          status: "not_started" | "review" | "completed";
          completed_at: string | null;
          notes: string | null;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          task_id: string;
          status?: "not_started" | "review" | "completed";
          completed_at?: string | null;
          notes?: string | null;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          task_id?: string;
          status?: "not_started" | "review" | "completed";
          completed_at?: string | null;
          notes?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      user_field_options: {
        Row: {
          id: string;
          user_id: string;
          field: "role" | "location" | "block_type";
          value: string;
          hidden: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          field: "role" | "location" | "block_type";
          value: string;
          hidden?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          field?: "role" | "location" | "block_type";
          value?: string;
          hidden?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };

      // ─── Resume Builder: master library ────────────────────────────────
      planner_blocks: {
        Row: {
          created_at: string;
          end_at: string;
          id: string;
          kind: "task" | "starter" | "break";
          locked: boolean;
          start_at: string;
          status: "planned" | "done" | "skipped";
          task_id: string | null;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          end_at: string;
          id?: string;
          kind?: "task" | "starter" | "break";
          locked?: boolean;
          start_at: string;
          status?: "planned" | "done" | "skipped";
          task_id?: string | null;
          title: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          end_at?: string;
          id?: string;
          kind?: "task" | "starter" | "break";
          locked?: boolean;
          start_at?: string;
          status?: "planned" | "done" | "skipped";
          task_id?: string | null;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "planner_blocks_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "planner_tasks";
            referencedColumns: ["id"];
          }
        ];
      };
      planner_calendar_events: {
        Row: {
          all_day: boolean;
          created_at: string;
          end_at: string;
          external_id: string | null;
          id: string;
          source: string;
          start_at: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          all_day?: boolean;
          created_at?: string;
          end_at: string;
          external_id?: string | null;
          id?: string;
          source?: string;
          start_at: string;
          title: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          all_day?: boolean;
          created_at?: string;
          end_at?: string;
          external_id?: string | null;
          id?: string;
          source?: string;
          start_at?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      planner_changes: {
        Row: {
          action: "create" | "move" | "resize" | "postpone" | "complete" | "drop" | "pin" | "unpin";
          after: Json | null;
          before: Json | null;
          created_at: string;
          entity_id: string;
          entity_type: string;
          id: string;
          reason: string | null;
          user_id: string;
        };
        Insert: {
          action: "create" | "move" | "resize" | "postpone" | "complete" | "drop" | "pin" | "unpin";
          after?: Json | null;
          before?: Json | null;
          created_at?: string;
          entity_id: string;
          entity_type: string;
          id?: string;
          reason?: string | null;
          user_id: string;
        };
        Update: {
          action?: "create" | "move" | "resize" | "postpone" | "complete" | "drop" | "pin" | "unpin";
          after?: Json | null;
          before?: Json | null;
          created_at?: string;
          entity_id?: string;
          entity_type?: string;
          id?: string;
          reason?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      planner_goal_logs: {
        Row: {
          count: number;
          goal_key: string;
          local_date: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          count?: number;
          goal_key: string;
          local_date: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          count?: number;
          goal_key?: string;
          local_date?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      planner_inbox_items: {
        Row: {
          created_at: string;
          id: string;
          raw_text: string;
          status: "new" | "triaged" | "discarded";
          task_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          raw_text: string;
          status?: "new" | "triaged" | "discarded";
          task_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          raw_text?: string;
          status?: "new" | "triaged" | "discarded";
          task_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "planner_inbox_items_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "planner_tasks";
            referencedColumns: ["id"];
          }
        ];
      };
      planner_goals: {
        Row: {
          archived_at: string | null;
          created_at: string;
          id: string;
          key: string;
          label: string;
          sort: number;
          target: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          id?: string;
          key: string;
          label: string;
          sort?: number;
          target?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          id?: string;
          key?: string;
          label?: string;
          sort?: number;
          target?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      planner_integrations: {
        Row: {
          created_at: string;
          id: string;
          kind: "calendar_sync" | "calendar_feed";
          last_used_at: string | null;
          revoked_at: string | null;
          token_hash: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          kind: "calendar_sync" | "calendar_feed";
          last_used_at?: string | null;
          revoked_at?: string | null;
          token_hash: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: "calendar_sync" | "calendar_feed";
          last_used_at?: string | null;
          revoked_at?: string | null;
          token_hash?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      planner_preferences: {
        Row: {
          buffer_min: number;
          created_at: string;
          deep_work_max: number;
          deep_work_min: number;
          goal_applications: number;
          goal_connections: number;
          goal_followups: number;
          show_event_titles: boolean;
          starter_min: number;
          timezone: string;
          top_n: number;
          updated_at: string;
          user_id: string;
          work_end: string;
          work_start: string;
        };
        Insert: {
          buffer_min?: number;
          created_at?: string;
          deep_work_max?: number;
          deep_work_min?: number;
          goal_applications?: number;
          goal_connections?: number;
          goal_followups?: number;
          show_event_titles?: boolean;
          starter_min?: number;
          timezone?: string;
          top_n?: number;
          updated_at?: string;
          user_id: string;
          work_end?: string;
          work_start?: string;
        };
        Update: {
          buffer_min?: number;
          created_at?: string;
          deep_work_max?: number;
          deep_work_min?: number;
          goal_applications?: number;
          goal_connections?: number;
          goal_followups?: number;
          show_event_titles?: boolean;
          starter_min?: number;
          timezone?: string;
          top_n?: number;
          updated_at?: string;
          user_id?: string;
          work_end?: string;
          work_start?: string;
        };
        Relationships: [];
      };
      planner_projects: {
        Row: {
          archived_at: string | null;
          color: string | null;
          created_at: string;
          id: string;
          kind: "job_search" | "grad_school" | "coursework" | "internship" | "teaching" | "personal" | "other";
          name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          archived_at?: string | null;
          color?: string | null;
          created_at?: string;
          id?: string;
          kind?: "job_search" | "grad_school" | "coursework" | "internship" | "teaching" | "personal" | "other";
          name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          archived_at?: string | null;
          color?: string | null;
          created_at?: string;
          id?: string;
          kind?: "job_search" | "grad_school" | "coursework" | "internship" | "teaching" | "personal" | "other";
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      planner_tasks: {
        Row: {
          completed_at: string | null;
          created_at: string;
          due_at: string | null;
          estimate_min: number | null;
          first_step: string | null;
          id: string;
          importance: 1 | 2 | 3;
          notes: string | null;
          parent_id: string | null;
          project_id: string | null;
          source: string;
          status: "todo" | "doing" | "done" | "dropped";
          title: string;
          top3_date: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          due_at?: string | null;
          estimate_min?: number | null;
          first_step?: string | null;
          id?: string;
          importance?: 1 | 2 | 3;
          notes?: string | null;
          parent_id?: string | null;
          project_id?: string | null;
          source?: string;
          status?: "todo" | "doing" | "done" | "dropped";
          title: string;
          top3_date?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          due_at?: string | null;
          estimate_min?: number | null;
          first_step?: string | null;
          id?: string;
          importance?: 1 | 2 | 3;
          notes?: string | null;
          parent_id?: string | null;
          project_id?: string | null;
          source?: string;
          status?: "todo" | "doing" | "done" | "dropped";
          title?: string;
          top3_date?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      referral_contacts: {
        Row: {
          id: string;
          user_id: string;
          full_name: string;
          company: string | null;
          title: string | null;
          linkedin_url: string | null;
          relationship: ReferralRelationship;
          hook: string | null;
          notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          full_name: string;
          company?: string | null;
          title?: string | null;
          linkedin_url?: string | null;
          relationship?: ReferralRelationship;
          hook?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          full_name?: string;
          company?: string | null;
          title?: string | null;
          linkedin_url?: string | null;
          relationship?: ReferralRelationship;
          hook?: string | null;
          notes?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      referral_asks: {
        Row: {
          id: string;
          user_id: string;
          contact_id: string;
          application_id: string;
          stage: ReferralStage;
          referral_method: ReferralMethod | null;
          follow_up_count: number;
          next_action_at: string | null;
          next_action_kind: ReferralNextActionKind | null;
          last_contacted_at: string | null;
          referred_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          contact_id: string;
          application_id: string;
          stage?: ReferralStage;
          referral_method?: ReferralMethod | null;
          follow_up_count?: number;
          next_action_at?: string | null;
          next_action_kind?: ReferralNextActionKind | null;
          last_contacted_at?: string | null;
          referred_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          contact_id?: string;
          application_id?: string;
          stage?: ReferralStage;
          referral_method?: ReferralMethod | null;
          follow_up_count?: number;
          next_action_at?: string | null;
          next_action_kind?: ReferralNextActionKind | null;
          last_contacted_at?: string | null;
          referred_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      referral_messages: {
        Row: {
          id: string;
          user_id: string;
          ask_id: string;
          kind: ReferralMessageKind;
          channel: ReferralChannel;
          body: string;
          source: ReferralMessageSource;
          sent_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          ask_id: string;
          kind: ReferralMessageKind;
          channel: ReferralChannel;
          body: string;
          source?: ReferralMessageSource;
          sent_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          ask_id?: string;
          kind?: ReferralMessageKind;
          channel?: ReferralChannel;
          body?: string;
          source?: ReferralMessageSource;
          sent_at?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      referral_style_rules: {
        Row: {
          id: string;
          user_id: string;
          text: string;
          kind: ReferralMessageKind | null;
          status: StyleRuleStatus;
          evidence_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          text: string;
          kind?: ReferralMessageKind | null;
          status?: StyleRuleStatus;
          evidence_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          text?: string;
          kind?: ReferralMessageKind | null;
          status?: StyleRuleStatus;
          evidence_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      referral_templates: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          kind: ReferralMessageKind;
          body: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          kind: ReferralMessageKind;
          body: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          kind?: ReferralMessageKind;
          body?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      resume_library_blocks: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          default_section_title: string;
          layout_kind: LayoutKind;
          title: string | null;
          subtitle: string | null;
          organization: string | null;
          location: string | null;
          start_date: string | null;
          end_date: string | null;
          education_data: EducationData | null;
          skills_data: SkillsData | null;
          type_label: string | null;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          default_section_title: string;
          layout_kind: LayoutKind;
          title?: string | null;
          subtitle?: string | null;
          organization?: string | null;
          location?: string | null;
          start_date?: string | null;
          end_date?: string | null;
          education_data?: EducationData | null;
          skills_data?: SkillsData | null;
          type_label?: string | null;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          default_section_title?: string;
          layout_kind?: LayoutKind;
          title?: string | null;
          subtitle?: string | null;
          organization?: string | null;
          location?: string | null;
          start_date?: string | null;
          end_date?: string | null;
          education_data?: EducationData | null;
          skills_data?: SkillsData | null;
          type_label?: string | null;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      resume_library_bullets: {
        Row: {
          id: string;
          user_id: string;
          block_id: string;
          content: string;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          block_id: string;
          content: string;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          block_id?: string;
          content?: string;
          sort_order?: number;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };

      // ─── Resume Builder: editable draft (read-only via the Data API — ──
      // all mutation happens through the RPC functions below) ────────────
      resumes: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          target_company: string | null;
          target_role: string | null;
          style_settings: StyleSettings;
          target_length: TargetLength;
          revision: number;
          archived_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      resume_headers: {
        Row: {
          id: string;
          resume_id: string;
          user_id: string;
          full_name: string | null;
          email: string | null;
          phone: string | null;
          location: string | null;
          linkedin_url: string | null;
          github_url: string | null;
          portfolio_url: string | null;
          custom_links: CustomLinks;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      resume_sections: {
        Row: {
          id: string;
          user_id: string;
          resume_id: string;
          title: string;
          layout_kind: LayoutKind;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      resume_entries: {
        Row: {
          id: string;
          user_id: string;
          resume_id: string;
          section_id: string;
          source_block_id: string | null;
          source_block_updated_at: string | null;
          title: string | null;
          subtitle: string | null;
          organization: string | null;
          location: string | null;
          start_date: string | null;
          end_date: string | null;
          education_data: EducationData | null;
          skills_data: SkillsData | null;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      resume_entry_bullets: {
        Row: {
          id: string;
          user_id: string;
          resume_id: string;
          entry_id: string;
          source_bullet_id: string | null;
          content: string;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };

      // ─── Resume Builder: immutable versions (insert only via RPC) ──────
      resume_versions: {
        Row: {
          id: string;
          user_id: string;
          resume_id: string;
          version_number: number;
          version_type: VersionType;
          snapshot: Json;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      redeem_invite_code: {
        Args: { p_code: string };
        Returns: Json;
      };
      create_invite_code: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      revoke_invite_code: {
        Args: { p_id: string };
        Returns: boolean;
      };
      list_my_invites: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      reserve_ai_budget: {
        Args: { p_user_id: string; p_feature: string };
        Returns: Json;
      };
      get_public_progress_share: {
        Args: { p_token: string };
        Returns: unknown;
      };
      get_public_prep_share: {
        Args: { p_token: string };
        Returns: {
          display_name: string | null;
          completed_ids: string[];
          solved_last_7d: number;
        }[];
      };
      create_resume: {
        Args: { p_name: string; p_target_company?: string | null; p_target_role?: string | null };
        Returns: { resume_id: string; revision: number }[];
      };
      update_resume_metadata: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_name: string;
          p_target_company: string | null;
          p_target_role: string | null;
        };
        Returns: number;
      };
      update_resume_style: {
        Args: { p_resume_id: string; p_expected_revision: number; p_style_settings: Json };
        Returns: number;
      };
      update_resume_target_length: {
        Args: { p_resume_id: string; p_expected_revision: number; p_target_length: TargetLength };
        Returns: number;
      };
      set_resume_archived: {
        Args: { p_resume_id: string; p_expected_revision: number; p_archived: boolean };
        Returns: number;
      };
      update_resume_header: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_full_name: string | null;
          p_email: string | null;
          p_phone: string | null;
          p_location: string | null;
          p_linkedin_url: string | null;
          p_github_url: string | null;
          p_portfolio_url: string | null;
          p_custom_links: Json;
        };
        Returns: number;
      };
      delete_resume: {
        Args: { p_resume_id: string; p_expected_revision: number };
        Returns: { deleted: boolean }[];
      };
      duplicate_resume: {
        Args: { p_source_resume_id: string; p_new_name?: string | null };
        Returns: string;
      };
      create_section: {
        Args: { p_resume_id: string; p_expected_revision: number; p_title: string; p_layout_kind: LayoutKind };
        Returns: { section_id: string; revision: number }[];
      };
      rename_section: {
        Args: { p_resume_id: string; p_expected_revision: number; p_section_id: string; p_title: string };
        Returns: number;
      };
      delete_section: {
        Args: { p_resume_id: string; p_expected_revision: number; p_section_id: string };
        Returns: number;
      };
      reorder_sections: {
        Args: { p_resume_id: string; p_expected_revision: number; p_ordered_section_ids: string[] };
        Returns: number;
      };
      copy_block_into_section: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_section_id: string;
          p_block_id: string;
          p_bullet_ids: string[];
        };
        Returns: { entry_id: string; revision: number }[];
      };
      update_entry: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_entry_id: string;
          p_title: string | null;
          p_subtitle: string | null;
          p_organization: string | null;
          p_location: string | null;
          p_start_date: string | null;
          p_end_date: string | null;
          p_education_data: Json | null;
          p_skills_data: Json | null;
        };
        Returns: number;
      };
      remove_entry: {
        Args: { p_resume_id: string; p_expected_revision: number; p_entry_id: string };
        Returns: number;
      };
      match_embeddings: {
        Args: { query_embedding: string; in_model: string; in_source_types: EmbeddingSourceType[]; match_count?: number };
        Returns: { source_type: EmbeddingSourceType; source_id: string; similarity: number }[];
      };
      move_entry: {
        Args: { p_resume_id: string; p_expected_revision: number; p_entry_id: string; p_target_section_id: string };
        Returns: number;
      };
      reorder_entries: {
        Args: { p_resume_id: string; p_expected_revision: number; p_section_id: string; p_ordered_entry_ids: string[] };
        Returns: number;
      };
      update_entry_bullet: {
        Args: { p_resume_id: string; p_expected_revision: number; p_bullet_id: string; p_content: string };
        Returns: number;
      };
      remove_entry_bullet: {
        Args: { p_resume_id: string; p_expected_revision: number; p_bullet_id: string };
        Returns: number;
      };
      reorder_entry_bullets: {
        Args: { p_resume_id: string; p_expected_revision: number; p_entry_id: string; p_ordered_bullet_ids: string[] };
        Returns: number;
      };
      add_bullet_from_library: {
        Args: { p_resume_id: string; p_expected_revision: number; p_entry_id: string; p_library_bullet_id: string };
        Returns: { bullet_id: string; revision: number }[];
      };
      create_resume_version: {
        Args: { p_resume_id: string; p_expected_revision: number; p_version_type: VersionType };
        Returns: { version_id: string; version_number: number; created_at: string }[];
      };
      add_custom_entry: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_section_id: string;
          p_title: string | null;
          p_subtitle: string | null;
          p_organization: string | null;
          p_location: string | null;
          p_start_date: string | null;
          p_end_date: string | null;
          p_education_data: Json | null;
          p_skills_data: Json | null;
        };
        Returns: { entry_id: string; revision: number }[];
      };
      add_custom_bullet: {
        Args: { p_resume_id: string; p_expected_revision: number; p_entry_id: string; p_content: string };
        Returns: { bullet_id: string; revision: number }[];
      };
      apply_library_update: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_entry_id: string;
          p_apply_fields: string[];
          p_update_bullet_ids: string[];
          p_add_library_bullet_ids: string[];
          p_remove_bullet_ids: string[];
          p_confirm_removals: boolean;
        };
        Returns: {
          revision: number;
          fields_applied: number;
          bullets_updated: number;
          bullets_added: number;
          bullets_removed: number;
        }[];
      };
      move_entry_to_position: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_entry_id: string;
          p_target_section_id: string;
          p_ordered_entry_ids: string[];
        };
        Returns: { revision: number; section_id: string; ordered_entry_ids: string[] }[];
      };
      save_bullet_as_library_bullet: {
        Args: { p_resume_id: string; p_expected_revision: number; p_bullet_id: string; p_block_id: string };
        Returns: { library_bullet_id: string; revision: number }[];
      };
      restore_entry: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_section_id: string;
          p_position: number;
          p_title: string | null;
          p_subtitle: string | null;
          p_organization: string | null;
          p_location: string | null;
          p_start_date: string | null;
          p_end_date: string | null;
          p_education_data: Json | null;
          p_skills_data: Json | null;
          p_source_block_id: string | null;
          p_bullets: { content: string; source_bullet_id: string | null }[];
        };
        Returns: { entry_id: string; bullet_ids: string[]; revision: number }[];
      };
      restore_bullet: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_entry_id: string;
          p_position: number;
          p_content: string;
          p_source_bullet_id: string | null;
        };
        Returns: { bullet_id: string; revision: number }[];
      };
      restore_section: {
        Args: {
          p_resume_id: string;
          p_expected_revision: number;
          p_position: number;
          p_title: string;
          p_layout_kind: LayoutKind;
        };
        Returns: { section_id: string; revision: number }[];
      };
      // ── Step 3 ────────────────────────────────────────────────────────────
      restore_resume_from_version: {
        Args: { p_resume_id: string; p_expected_revision: number; p_version_id: string };
        Returns: number;
      };
      set_application_resume_version: {
        Args: {
          p_application_id: string;
          p_resume_version_id: string | null;
          p_confirm_replace?: boolean;
        };
        Returns: boolean;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];

export type TablesInsert<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Insert"];

export type TablesUpdate<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Update"];

export type Functions<T extends keyof Database["public"]["Functions"]> =
  Database["public"]["Functions"][T];
