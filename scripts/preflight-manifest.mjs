/**
 * What a deployed project must contain, migration by migration.
 *
 * `scripts/preflight.mjs` checks every entry against the live project, and
 * `tests/preflight-manifest.test.ts` fails when a migration adds a table that
 * is missing here — so a new migration cannot ship without a matching check.
 *
 * Object names are exactly what `supabase/migrations/*.sql` creates. Keep the
 * `migration` field accurate: it is what the operator is told to apply.
 */

/** Every migration file, so coverage is obvious (and testable). */
export const MIGRATION_FILES = [
  '0001_schema.sql',
  '0002_functions.sql',
  '0003_rls.sql',
  '0004_storage.sql',
  '0005_sold_visibility_reactivation.sql',
  '0006_account_favorites_chat.sql',
  '0007_parts_and_visit_metadata.sql',
  '0008_vehicle_condition_fields.sql',
  '0009_social_profiles.sql',
  '0010_platform_flows.sql',
  '0011_profile_story_media.sql',
  '0012_notification_history.sql',
  '0013_health_probes.sql',
  '0014_vehicle_category_specs.sql',
  '0015_vehicle_category_backfill.sql',
  '0016_body_type_backfill.sql',
  '0017_search_fuel_filter.sql',
  '0018_photo_bucket.sql',
  '0019_photo_bucket.sql',
  '0020_notification_item_reads.sql',
  '0021_support_threads.sql',
  '0022_support_reply_events.sql',
  '0023_search_normalization.sql',
  '0024_stored_search_text.sql',
  '0025_push_subscriptions.sql',
  '0026_search_punctuation.sql',
  '0027_backfill_stored_search_text.sql',
  '0028_guard_payment_callback.sql',
  '0029_restrict_function_grants.sql',
  '0030_schedule_listing_expiry.sql',
  '0031_revoke_get_seller_phone.sql',
  '0032_monitor_events.sql',
  '0033_support_contact_verified.sql',
  '0034_account_media_cleanup.sql',
  '0035_account_deletion_restrict.sql',
  '0036_account_deletion_audit.sql',
  '0037_account_media_cleanup_lease.sql',
  '0038_account_media_cleanup_bucket_showroom.sql',
  '0039_saved_searches.sql',
  '0040_saved_searches_save_reopen_only.sql',
  '0041_publish_listing_transaction.sql',
  '0042_saved_search_alerts.sql',
  '0043_saved_search_price_drop_alerts.sql',
  '0044_owner_alert_failures.sql',
  '0045_inspection_booking_reference.sql',
  '0046_booking_confirmation_failures.sql',
  '0047_admin_audit_log.sql',
  '0048_admin_access_state.sql',
  '0049_admin_mutation_rate_limits.sql',
];

/** Rows in `public` that the app reads or writes directly. */
export const TABLES = [
  { name: 'users', migration: '0001_schema.sql' },
  { name: 'showrooms', migration: '0001_schema.sql' },
  { name: 'showroom_staff', migration: '0001_schema.sql' },
  { name: 'subscription_plans', migration: '0001_schema.sql' },
  { name: 'subscriptions', migration: '0001_schema.sql' },
  { name: 'subscription_payments', migration: '0001_schema.sql' },
  { name: 'vehicles', migration: '0001_schema.sql' },
  { name: 'listings', migration: '0001_schema.sql' },
  { name: 'listing_photos', migration: '0001_schema.sql' },
  { name: 'inspection_reports', migration: '0001_schema.sql' },
  { name: 'report_versions', migration: '0001_schema.sql' },
  { name: 'report_photos', migration: '0001_schema.sql' },
  { name: 'conversations', migration: '0001_schema.sql' },
  { name: 'messages', migration: '0001_schema.sql' },
  { name: 'abuse_reports', migration: '0001_schema.sql' },
  { name: 'listing_favorites', migration: '0006_account_favorites_chat.sql' },
  { name: 'listing_views', migration: '0006_account_favorites_chat.sql' },
  { name: 'phone_reveal_events', migration: '0006_account_favorites_chat.sql' },
  { name: 'part_details', migration: '0007_parts_and_visit_metadata.sql' },
  { name: 'profile_customizations', migration: '0009_social_profiles.sql' },
  { name: 'seller_follows', migration: '0009_social_profiles.sql' },
  { name: 'story_submissions', migration: '0010_platform_flows.sql' },
  { name: 'inspection_bookings', migration: '0010_platform_flows.sql' },
  { name: 'support_requests', migration: '0010_platform_flows.sql' },
  { name: 'support_ticket_messages', migration: '0021_support_threads.sql' },
  { name: 'support_events', migration: '0022_support_reply_events.sql' },
  { name: 'ai_faq_counts', migration: '0010_platform_flows.sql' },
  { name: 'platform_settings', migration: '0010_platform_flows.sql' },
  { name: 'listing_events', migration: '0012_notification_history.sql' },
  { name: 'notification_reads', migration: '0012_notification_history.sql' },
  { name: 'health_probes', migration: '0013_health_probes.sql' },
  { name: 'monitor_events', migration: '0032_monitor_events.sql' },
  { name: 'owner_alert_failures', migration: '0044_owner_alert_failures.sql' },
  { name: 'booking_confirmation_failures', migration: '0046_booking_confirmation_failures.sql' },
  { name: 'account_media_cleanup', migration: '0034_account_media_cleanup.sql' },
  { name: 'account_deletion_audit', migration: '0036_account_deletion_audit.sql' },
  { name: 'admin_audit_log', migration: '0047_admin_audit_log.sql' },
  { name: 'admin_access_state', migration: '0048_admin_access_state.sql' },
  { name: 'admin_mutation_rate_limits', migration: '0049_admin_mutation_rate_limits.sql' },
  { name: 'push_subscriptions', migration: '0025_push_subscriptions.sql' },
  { name: 'saved_searches', migration: '0039_saved_searches.sql' },
  { name: 'saved_search_matches', migration: '0042_saved_search_alerts.sql' },
];

/** RPCs the server calls; a missing one breaks a feature quietly. */
export const RPCS = [
  { name: 'search_listings', migration: '0024_stored_search_text.sql' },
  { name: 'normalize_search', migration: '0023_search_normalization.sql' },
  { name: 'is_listing_public', migration: '0005_sold_visibility_reactivation.sql' },
  { name: 'get_seller_phone', migration: '0005_sold_visibility_reactivation.sql' },
  { name: 'effective_plan', migration: '0002_functions.sql' },
  { name: 'listing_limit_for', migration: '0002_functions.sql' },
  { name: 'count_listing_slots', migration: '0002_functions.sql' },
  { name: 'apply_payment_result', migration: '0002_functions.sql' },
  { name: 'expire_stale_listings', migration: '0002_functions.sql' },
  { name: 'increment_faq_topic', migration: '0010_platform_flows.sql' },
  { name: 'mark_notification_read', migration: '0012_notification_history.sql' },
  {
    name: 'record_listing_notification_event',
    migration: '0012_notification_history.sql',
  },
  {
    name: 'claim_account_media_cleanup',
    migration: '0037_account_media_cleanup_lease.sql',
  },
  {
    name: 'publish_listing',
    migration: '0041_publish_listing_transaction.sql',
  },
  {
    name: 'check_admin_mutation_rate_limit',
    migration: '0049_admin_mutation_rate_limits.sql',
  },
];

/** Storage buckets and whether clients may read them without a secret. */
export const BUCKETS = [
  { id: 'photos', public: true, migration: '0018_photo_bucket.sql' },
  { id: 'listing-photos', public: true, migration: '0004_storage.sql' },
  { id: 'report-photos', public: true, migration: '0004_storage.sql' },
  { id: 'showroom-licenses', public: false, migration: '0004_storage.sql' },
  { id: 'profile-media', public: true, migration: '0011_profile_story_media.sql' },
  { id: 'story-media', public: true, migration: '0011_profile_story_media.sql' },
];

/** Views the public catalogue reads through (redefined by later migrations). */
export const VIEWS = [
  { name: 'listing_cards', migration: '0007_parts_and_visit_metadata.sql' },
];

/** Columns added by migrations, checked so an ALTER-only migration is caught. */
export const COLUMNS = [
  { table: 'messages', column: 'kind', migration: '0007_parts_and_visit_metadata.sql' },
  { table: 'messages', column: 'visit_date', migration: '0007_parts_and_visit_metadata.sql' },
  { table: 'vehicles', column: 'paint_condition', migration: '0008_vehicle_condition_fields.sql' },
  { table: 'vehicles', column: 'third_party_insurance', migration: '0008_vehicle_condition_fields.sql' },
  // Motorcycle / heavy-machinery page specs (0014).
  { table: 'vehicles', column: 'category', migration: '0014_vehicle_category_specs.sql' },
  { table: 'vehicles', column: 'body_type', migration: '0014_vehicle_category_specs.sql' },
  { table: 'vehicles', column: 'engine_cc', migration: '0014_vehicle_category_specs.sql' },
  { table: 'vehicles', column: 'bike_type', migration: '0014_vehicle_category_specs.sql' },
  { table: 'vehicles', column: 'heavy_type', migration: '0014_vehicle_category_specs.sql' },
  { table: 'vehicles', column: 'working_hours', migration: '0014_vehicle_category_specs.sql' },
  // Folded search copy written with each row (0024).
  { table: 'vehicles', column: 'model_search', migration: '0024_stored_search_text.sql' },
  { table: 'vehicles', column: 'trim_search', migration: '0024_stored_search_text.sql' },
  { table: 'vehicles', column: 'brand_search', migration: '0024_stored_search_text.sql' },
  { table: 'listings', column: 'description_search', migration: '0024_stored_search_text.sql' },
  { table: 'part_details', column: 'title_search', migration: '0024_stored_search_text.sql' },
  { table: 'saved_searches', column: 'alert_channel', migration: '0042_saved_search_alerts.sql' },
  { table: 'saved_search_matches', column: 'listing_event_id', migration: '0043_saved_search_price_drop_alerts.sql' },
  { table: 'saved_search_matches', column: 'previous_price_irr', migration: '0043_saved_search_price_drop_alerts.sql' },
  { table: 'saved_search_matches', column: 'price_irr', migration: '0043_saved_search_price_drop_alerts.sql' },
  { table: 'inspection_bookings', column: 'reference_code', migration: '0045_inspection_booking_reference.sql' },
];
