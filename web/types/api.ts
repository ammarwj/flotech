import type { CustomFieldAnswers, PublicAnswer, RegistrationFormSchema } from "@/lib/registration-form";

export interface ApiEnvelope<T> {
  success: boolean;
  message: string;
  data: T;
}

export interface AuthUser {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  avatar_url: string | null;
  role: "super_admin" | "user";
  /** Which dashboard the next login opens in. */
  default_mode: DashboardModeValue;
  is_verified: boolean;
  /**
   * True while the account still holds a password somebody else chose for it —
   * what the officiating invite issues. The shell renders nothing but the
   * change-password takeover until it clears, and the server refuses the duty
   * surface regardless of what the shell does.
   */
  must_change_password: boolean;
  email_verified_at: string | null;
  /**
   * Events this account is crew on. Unlike the other relation-backed fields the
   * API can send, this one arrives on *every* auth response — it is what tells
   * the shell a referee is a referee. A task account owns no organization and
   * manages no team, so without it the app sees an empty account and lands them
   * on the organizer dashboard.
   */
  officiating?: OfficiatingAssignment[];
  /**
   * Events this account operates — the second account type a user can hold
   * with no `organization_members` seat at all, same reasoning as
   * `officiating`: a user whose only row anywhere is in `event_operators`
   * owns no organization, so without this field they look like an empty
   * account and `isCrewOnly()`/OrganizerLayout send them to /onboarding.
   * Arrives on every auth response, same as `officiating`.
   */
  operating?: OperatingAssignment[];
  /**
   * Derived server-side from what the account has done (owns/belongs to an
   * organization = organizer, registered a team = participant) — not from
   * `default_mode`, which is only the last hat worn in the switcher. Empty for
   * an account that has done neither, which is what a task account provisioned
   * from a personnel row looks like; that is how ModeSwitcher tells crew-only
   * accounts from a referee who also manages a team. Optional because the admin
   * user list is the other caller and pages through hundreds of rows.
   */
  account_types?: AccountType[];
}

export interface OperatingAssignment {
  event_id: string;
}

export interface OfficiatingAssignment {
  event_id: string;
  event_name: string;
  kind: EventPersonnelKind;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  user: AuthUser;
}

export interface Plan {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  /** One-time, per event. There is no billing cycle. */
  price: number;
  is_active: boolean;
  is_public: boolean;
  sort_order: number;
  features?: Record<string, string>;
  feature_details?: PlanFeatureDetail[];
}

/** One feature definition resolved against a plan; `value` is null when the plan lacks it. */
export interface PlanFeatureDetail {
  key: string;
  label: string;
  group: string | null;
  type: "boolean" | "numeric" | "text";
  description: string | null;
  value: string | null;
  included: boolean;
}

export interface FeatureDefinition {
  id: string;
  feature_key: string;
  feature_label: string;
  feature_group: string | null;
  feature_type: "boolean" | "numeric" | "text";
  description: string | null;
  sort_order: number;
}

export type DiscountType = "percent" | "fixed";

/**
 * A discount code for plan checkout, managed in /admin/discount-codes.
 *
 * `plan_ids` EMPTY means every plan — the code is unrestricted, not inert.
 * `redeemed_count` and `reserved_count` are derived from the orders themselves
 * (there is no counter column), which is why deleting a code is safe.
 */
export interface DiscountCode {
  id: string;
  code: string;
  description: string | null;
  discount_type: DiscountType;
  discount_value: number;
  /** Ceiling for percent codes; null = uncapped, ignored for fixed ones. */
  max_discount: number | null;
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
  /** null = no quota. */
  max_redemptions: number | null;
  once_per_organization: boolean;
  redeemed_count: number;
  /** Unpaid invoices holding a quota slot. They expire on their own. */
  reserved_count: number;
  plan_ids?: string[];
  created_at?: string;
}

/**
 * What a code would do to a plan's price, straight from the server.
 *
 * The client never computes a discount: this `amount` is what the fee preview
 * in the channel picker is built from and what the checkout will charge.
 */
export interface DiscountPreview {
  code: string;
  description: string | null;
  discount_type: DiscountType;
  discount_value: number;
  discount_amount: number;
  /** The catalogue price the discount came off. */
  price: number;
  amount: number;
}

/**
 * A discount code a participant may type while registering for ONE event,
 * managed by the organizer at /organizer/events/{id}/discount-codes.
 *
 * The participant twin of `DiscountCode`, and a separate type for the same
 * reasons it is a separate table: it is event-keyed and organizer-owned, it has
 * no plan scope at all, and `once_per_user` replaces `once_per_organization`.
 * `redeemed_count`/`reserved_count` are derived from the registrations
 * themselves (there is no counter column), which is why deleting a code is safe
 * — every bill snapshots what it charged.
 *
 * `DiscountPreview` is shared with plan checkout rather than duplicated: both
 * answer "what would this code do to this price".
 */
export interface EventDiscountCode {
  id: string;
  event_id: string;
  code: string;
  description: string | null;
  discount_type: DiscountType;
  discount_value: number;
  /** Ceiling for percent codes; null = uncapped, ignored for fixed ones. */
  max_discount: number | null;
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
  /** null = no quota. */
  max_redemptions: number | null;
  once_per_user: boolean;
  redeemed_count: number;
  /** Unpaid registrations holding a quota slot. They release on their own. */
  reserved_count: number;
  created_at?: string;
}

/**
 * One audience an organizer can write to, as the server's catalogue describes
 * it — `App\Support\BroadcastAudiences`.
 *
 * The keys are not a union type on purpose: they are a server catalogue that may
 * grow a rail without the client being redeployed, and a union here would make
 * an unknown key a type error rather than a row that simply renders its label.
 * `group` is what the form brackets them by.
 */
export interface BroadcastAudience {
  key: string;
  label: string;
  group: string;
  /**
   * What this rail holds on its own. Deliberately NOT expected to add up to a
   * preview total: counted alone there is nobody to deduplicate against.
   */
  count: number;
  /**
   * Registrations on this rail with no email address at all — offline team
   * entries, which have a phone number and no account. The number is published
   * rather than hidden because an organizer who believes a letter reached every
   * team is this feature's worst failure.
   */
  skipped: number;
}

/** What ticking a set of audiences would actually reach, deduplicated. */
export interface BroadcastPreview {
  audiences: { key: string; label: string; count: number; skipped: number }[];
  recipients: number;
  skipped_no_email: number;
}

/**
 * A sent announcement.
 *
 * There is no `status` field, and that is the server's design rather than an
 * omission: progress is the three counts, derived from the recipient rows, so
 * nothing can contradict them. The client does the phrasing.
 */
export interface EventBroadcast {
  id: string;
  subject: string;
  body: string;
  audiences: { key: string; label: string }[];
  recipients_total: number;
  skipped_no_email: number;
  pending_count: number;
  sent_count: number;
  failed_count: number;
  author_name?: string | null;
  created_at?: string;
}

/**
 * One address a broadcast was written to.
 *
 * `error` travels with the row because the reason to open the list at all is the
 * handful that did not arrive, and "gagal" with nothing attached sends the
 * organizer to ask us something the row already knows.
 */
export interface EventBroadcastRecipient {
  id: string;
  email: string;
  name?: string | null;
  audience: string;
  audience_label: string;
  status: "pending" | "sent" | "failed";
  error?: string | null;
  sent_at?: string | null;
}

/** Avatar gradients are looked up in `lib/landing.ts`; the API only stores the key. */
export type AvatarPreset = "brand" | "purple" | "pink" | "success" | "amber" | "blue";

export interface Testimonial {
  id: string;
  quote: string;
  name: string;
  role: string;
  initials: string;
  avatar_preset: AvatarPreset;
  rating: number;
  is_active: boolean;
  sort_order: number;
}

export interface Faq {
  id: string;
  question: string;
  answer: string;
  is_active: boolean;
  sort_order: number;
}

export interface BlogCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  sort_order: number;
  /**
   * Only present where the endpoint counted them. On the public endpoint it is
   * a count of *published* posts, which is also why a zero-count category is
   * never returned at all — a filter chip leading to an empty grid is a dead
   * end the visitor only discovers by clicking it.
   */
  posts_count?: number;
}

/** Card shape. No `body`: a nine-article index would otherwise ship nine articles. */
export interface BlogPostSummary {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  cover_url: string | null;
  author_name: string;
  read_minutes: number;
  is_featured: boolean;
  views: number;
  /** Null = draft. A future date = scheduled; neither is ever public. */
  published_at: string | null;
  category?: BlogCategory;
}

/**
 * The full article. `body` is HTML, already sanitised by the API on write
 * (App\Support\HtmlSanitizer) — that is what makes it safe to render with
 * dangerouslySetInnerHTML, and it is only true because one service owns every
 * write to the column.
 */
export interface BlogPost extends BlogPostSummary {
  blog_category_id: string | null;
  body: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface BlogArticle {
  post: BlogPost;
  /** Up to three more to read next; same category first, newest otherwise. */
  related: BlogPostSummary[];
}

export type SocialPlatform = "instagram" | "youtube" | "x" | "tiktok" | "facebook";

/** Profile URLs per platform. Unset platforms are `null` (or absent, publicly). */
export type SocialLinks = Partial<Record<SocialPlatform, string | null>>;

/**
 * How to reach flo-event itself — rendered in the footer, edited by super_admin
 * at /admin/site-settings. One record, so no id and nothing to list.
 *
 * The public endpoint omits the platforms nobody filled in; the admin one keeps
 * all five (as `null`) so the settings form binds to a stable set of inputs.
 */
export interface SiteSettings {
  contact_email: string | null;
  contact_phone: string | null;
  /**
   * Admin-only now. It was the Professional card's "Hubungi Sales" CTA; the
   * catalogue went self-serve, no enterprise tier replaced it, and
   * PublicSiteSettingResource stopped shipping it — so nothing public reads it.
   */
  sales_email: string | null;
  /**
   * Platform branding, uploaded at /admin/site-settings. Public, unlike the
   * fields around them: the nav, footer and favicon render for logged-out
   * visitors. Null means "use the built-in mark".
   */
  logo_url: string | null;
  favicon_url: string | null;
  social_links: SocialLinks;
  /**
   * The platform's own account — where an organizer transfers for a plan while
   * a super admin has the gateway switched off. Admin endpoint only; the public
   * footer shape omits these entirely.
   */
  bank_name?: string | null;
  bank_code?: string | null;
  account_number?: string | null;
  account_holder?: string | null;
}

/**
 * One counter in the landing page's proof strip — see GET /stats, which returns
 * however many a super admin left switched on, already in display order.
 *
 * Raw numbers: the compact form ("38rb") is presentation and lives in
 * lib/landing.ts. A value of 0 is shipped as 0 and printed as "0"; the server
 * deliberately does not hide zeroes, because that would change the column count
 * from request to request.
 */
export interface LandingStat {
  key: string;
  label: string;
  value: number;
}

/**
 * The same counter seen from /admin/landing-stats: every metric in the catalog,
 * inactive ones included, with its number so the page can preview what switching
 * one on would show.
 *
 * `label` is always the effective one; `default_label` is what the catalog in the
 * API says, and it is the placeholder the input shows — an emptied label means
 * "inherit", not "blank heading". `is_overridden` is whether a row exists at all.
 */
export interface LandingStatSetting extends LandingStat {
  default_label: string;
  is_active: boolean;
  sort_order: number;
  is_overridden: boolean;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  banner_url: string | null;
  description: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  social_links: SocialLinks;
  custom_domain: string | null;
  owner_id: string;
  /**
   * How the signed-in user relates to this org. An `operator` records results
   * but cannot sign them off, so the dashboard hides ratifying controls.
   */
  my_role: "owner" | "admin" | "operator" | null;
  /**
   * Platform-wide, not a property of this org: false means a super admin has
   * switched Midtrans off and all sales run on manual bank transfer.
   */
  payment_gateway_enabled: boolean;
  /** Whether a primary payout account exists — the manual-transfer destination. */
  has_bank_account: boolean;
  /**
   * A manual plan payment sitting in the super admin's queue. Derived, and it
   * rides here rather than on its own endpoint because the banner reading it
   * renders for `operator` members too, who can't call /subscriptions.
   */
  plan_payment_awaiting_verification: boolean;
  /** Paid plans not yet spent on an event — drives the "you're holding one" banner. */
  unconsumed_plan_orders_count: number;
}

export type PlanOrderStatus = "past_due" | "paid" | "cancelled";

/**
 * The slim plan an event carries — enough to gate on, without the thirteen
 * `feature_details` entries the events list would repeat per row. Mirrors
 * PlanSummaryResource.
 */
export interface PlanSummary {
  id: string;
  name: string;
  slug: string;
  features?: Record<string, string>;
}

/**
 * One purchase of one plan, for one event.
 *
 * Extends ManualPaymentFields (declared further down) for the same reason ticket
 * orders and teams do: while the payment gateway is off, an organizer pays for a
 * plan by bank transfer and uploads a receipt. The difference is who verifies it
 * — a super admin, because the money lands in the platform's own account.
 *
 * A paid order with `event_id: null` is a *credit*: it entitles nothing until an
 * event spends it. `unconsumedOrders()` in lib/plan.ts is the only place that
 * pair should be read.
 */
export interface EventPlanOrder extends ManualPaymentFields {
  id: string;
  organization_id: string;
  plan_id: string | null;
  /** Issued at checkout — every order has one, paid or not. */
  invoice_number: string | null;
  /** Issued on payment — only paid orders have one. */
  receipt_number: string | null;
  /** Net of any discount — what was actually billed. */
  amount: number;
  /**
   * The discount redeemed at checkout, snapshotted onto the order. These stay
   * truthful after a super admin edits or deletes the code row, which is why
   * nothing reads the code back. Null / 0 when no code was used.
   */
  discount_code: string | null;
  discount_type: DiscountType | null;
  discount_value: number | null;
  discount_amount: number;
  status: PlanOrderStatus;
  /** The event this credit was spent on; null while it is still unspent. */
  event_id: string | null;
  consumed_at: string | null;
  event?: { id: string; name: string };
  /** Set on a top-up bill: the order it upgrades. Never itself a credit. */
  upgrade_of_id: string | null;
  /** True once a paid upgrade has taken this order's place — also not a credit. */
  superseded: boolean;
  /** When the owner was last nudged that this credit is unspent; null = never. */
  idle_reminded_at: string | null;
  midtrans_order_id: string | null;
  paid_at: string | null;
  /** Buyer-paid, on top of `amount`. `gateway_tax` is already inside `gateway_fee`. */
  payment_channel: string | null;
  gateway_fee: number;
  gateway_tax: number;
  service_fee: number;
  /** amount + gateway_fee + service_fee — what Midtrans charged. */
  gross_amount: number;
  plan?: Plan;
  /** Where to transfer. Only on an unpaid manual bill. */
  bank_account?: PublicBankAccount | null;
  /** Only in the super admin's verification queue, which spans organizations. */
  organization?: { id: string; name: string };
  /** Name of the super admin who accepted the receipt — approval log only. */
  verified_by?: string | null;

  /**
   * Domain add-on. `domain_kind` null means this order bought no domain, which
   * is every ordinary plan purchase — branch on that, not on the price being
   * zero: a super admin may legitimately set the configuration fee to 0.
   *
   * `amount` already includes `domain_addon_amount`. The setup/registration
   * pair beside it is the split the invoice prints, never something to add on
   * top — the same rule as `gateway_tax` inside `gateway_fee`.
   */
  domain_kind: DomainAddonKind | null;
  /**
   * The hostname bought, stored as a full name even for a subdomain. Null is
   * legitimate on a `register` order: the organizer may name it later, or leave
   * the choice to us, and the super admin fills it in on fulfilment.
   */
  domain_name: string | null;
  domain_setup_amount: number;
  domain_register_amount: number;
  domain_addon_amount: number;
  domain_fulfilled_at: string | null;
  /** Registrar reference, or why the requested name could not be had. */
  domain_note: string | null;
  /**
   * A human still has to go and register the name. Only `register` can ever be
   * true — the other two kinds are fulfilled by being paid for.
   */
  awaiting_domain_fulfilment: boolean;
  /**
   * An order with no plan: a domain bought on its own. It is never a credit, so
   * the billing page must not render it under "Paket siap dipakai" or print an
   * empty plan name.
   */
  addon_only: boolean;
  /** The event the domain is for — not always `event`, which is the credit ledger. */
  domain_event?: {
    id: string;
    name: string;
    slug: string;
    custom_domain: string | null;
    domain_status: DomainStatus;
  } | null;
  /** Name of the super admin who registered it — fulfilment log only. */
  domain_fulfilled_by?: string | null;
}

/** Which of the three ways an organizer got their hostname. */
export type DomainAddonKind = "own" | "register" | "subdomain";

/**
 * The add-on price list, from `/domain-addons`. Public, like `/plans`: it is
 * quoted on the pricing page before anyone logs in.
 */
export interface DomainAddonQuote {
  /** Charged on all three kinds — it is the work we do every time. */
  setup_fee: number;
  kinds: DomainAddonKind[];
  /** `total` is registration + setup: what the organizer actually pays. */
  tlds: { tld: string; price: number; total: number }[];
  /** The domain subdomains are issued under, e.g. `floevent.id`. */
  platform_domain: string;
}

/**
 * What an add-on would cost, resolved by the server.
 *
 * `amount` is the figure that gets handed to ChannelPicker — never one worked
 * out in the browser, for the reason DiscountPreview gives: a percentage fee
 * previewed over a price nobody is charged is the `effective_payment_method` bug
 * in another shape.
 */
export interface DomainAddonPreview {
  domain_kind: DomainAddonKind;
  /** Echoed as it will be stored, so the dialog can show the full hostname. */
  domain_name: string | null;
  setup_amount: number;
  register_amount: number;
  amount: number;
}

/**
 * Same shape as every other "start a payment" response — see PaymentStart. Read
 * it through `checkoutOutcome()` in lib/checkout.ts rather than branching on
 * `redirect_url` here: a null one means "manual", "activated" or "the gateway
 * call failed", and only the subscription's own status tells them apart.
 */
/** A plan this order may move up to, and what the move costs. */
export interface PlanUpgradeOption {
  plan: Plan;
  /** Target price minus what was already paid — never the full price. */
  price_difference: number;
}

export interface CheckoutResult extends PaymentStart {
  plan_order: EventPlanOrder;
}

// The vocabulary below is admin-managed data (see /catalog), so these are open
// string keys, not closed unions — a new sport or format appears without a
// deploy. Use useCatalog() to turn a key into a label/colour.
export type SportType = string;
export type TournamentFormat = string;
export type KnockoutRound = string;
export type Tiebreaker = string;
export type DrawMethod = string;

/** The engines the backend can actually run a format on. */
export type FormatEngine =
  | "league"
  | "knockout_single"
  | "knockout_double"
  | "hybrid"
  | "swiss";

/**
 * What shape a category's table has — and so which columns it shows, which
 * tiebreakers it offers, and what its points default to.
 *
 * `goal` counts gol, `set` counts game menang with the points behind them
 * (badminton tunggal/ganda, voli), `rubber` counts partai with the games and
 * points behind those (badminton beregu).
 */
export type StandingsContext = "goal" | "set" | "rubber";

export interface SportStatDef {
  key: string;
  label: string;
  short: string;
  /**
   * What the stat means to the engine. 'goal' cross-checks the score, 'assist'
   * can't outnumber the goals, and 'yellow'/'red' are what the suspension
   * engine reads — it may not look for a stat key by name, since an admin can
   * rename keys from /admin/sports.
   *
   * 'own_goal' is the one whose value counts for the **other** team; the
   * crossing-over lives in `goalTally()`, never in a component.
   */
  role: "goal" | "own_goal" | "assist" | "yellow" | "red" | null;
  /** Whether this column accepts a negative value (efisiensi, index). */
  allows_negative: boolean;
  /** Weight in the fair-play tiebreaker (yellow 1, red 3). 0 = not misconduct. */
  fair_play_weight: number;
}

/**
 * When a card turns into a ban. Every field is optional at rest: a sport or an
 * event that never set one inherits the layer below it.
 */
export interface DisciplineRuleValues {
  /** Yellows that accumulate into a ban. */
  yellow_threshold?: number;
  yellow_ban_matches?: number;
  red_ban_matches?: number;
  /** Yellows inside one match that amount to a sending-off. 0 = rule off. */
  yellows_per_expulsion?: number;
  expulsion_ban_matches?: number;
  /** Group-stage yellows wiped at the bracket. Hybrid categories only. */
  reset_yellow_on_knockout?: boolean;
  /**
   * Bracket round from which an outstanding ban is discharged — "nobody misses
   * the final". Distinct from `reset_yellow_on_knockout`, which only wipes the
   * running cautions and leaves an issued ban standing.
   */
  ban_amnesty_round?: BanAmnestyRound;
}

/** Mirrors DisciplineRules::AMNESTY_ROUNDS. 'off' is the explicit no. */
export type BanAmnestyRound = "off" | "semifinal" | "final";

export const BAN_AMNESTY_ROUNDS: { value: BanAmnestyRound; label: string }[] = [
  { value: "off", label: "Tidak ada — larangan tetap berlaku" },
  { value: "semifinal", label: "Mulai semifinal" },
  { value: "final", label: "Mulai final" },
];

/**
 * Berapa babak sebuah pertandingan dimainkan, dan berapa lama tiap babaknya.
 *
 * Tiap field opsional saat diam: cabang atau event yang tidak pernah mengisinya
 * mewarisi lapis di bawahnya — cermin `MatchClockRules` di server.
 *
 * `periods`/`period_minutes` saja tidak menjawab "cabang ini berjam?"; itu
 * `tracksClock()`, yang membaca `scoring`. Karena itu cabang berskor set
 * menyimpan `period_config: null`, bukan nilai yang tidak pernah dibaca.
 */
export interface PeriodConfigValues {
  periods?: number;
  period_minutes?: number;
  /** "Babak" / "Kuarter" — kata yang mendahului nomornya di papan skor. */
  label?: string;
}

/**
 * Berapa nama yang boleh ditulis di satu team sheet: inti, bangku pemain, lalu
 * ofisial yang duduk bersama mereka.
 *
 * Tiap field opsional saat diam — cabang atau event yang tidak pernah
 * mengisinya mewarisi lapis di bawahnya, cermin `SquadRules` di server. Field
 * yang dikosongkan di form harus **absen**, bukan `null` dan bukan `0`: null
 * menimpa lapis bawahnya, dan 0 bangku adalah nilai yang sah.
 *
 * Angkanya saja tidak menjawab "cabang ini punya susunan pemain?"; itu dibaca
 * dari `scoring`, gate yang sama dengan jam pertandingan. Karena itu cabang
 * berskor set menyimpan `squad_config: null`.
 */
export interface SquadConfigValues {
  starters?: number;
  /** 0 = tidak ada bangku. Bukan "tanpa batas". */
  max_substitutes?: number;
  /** Ofisial di bangku. 0 = tidak ada, dan tetap bukan "tanpa batas". */
  max_officials?: number;
}

/** A position a player of this sport can hold. The key is what a roster stores. */
export interface SportPositionDef {
  key: string;
  label: string;
}

/** A role a team official of this sport can hold (Pelatih Kepala, Manajer Tim…). */
export interface SportOfficialRoleDef {
  key: string;
  label: string;
}

export interface SportDef {
  slug: string;
  name: string;
  color: string;
  icon: string | null;
  /**
   * How a match is scored — and, for two of the four values, whether there is a
   * match at all. It says what *shape* of event the sport holds:
   *
   * - `"goal"`/`"set"` — fixtures, a table, a bracket, team entries, tickets.
   * - `"none"` — a fun run: no fixture, no table, no bracket. Its entrants are
   *   runners carrying their own QR, so it sells no spectator tickets.
   * - `"ticket"` — an Acara Umum: no fixture and no entrants either, spectator
   *   tickets *are* the event (a closing ceremony, a gala).
   *
   * `lib/event-kind.ts` is the single reader. Every gate there is spelled as a
   * **positive** list, never `!== "none"` — that negation is what admitted
   * `"ticket"` as a competition event when it was added, switching on Jadwal,
   * Klasemen and Pendaftaran over an event that can never have one.
   */
  scoring: "goal" | "set" | "none" | "ticket";
  /** Entrant shapes this sport can be run with. Squad-only for most sports. */
  participant_modes: ParticipantType[];
  default_match_minutes: number;
  /** Card thresholds this sport's events inherit; {} = platform defaults. */
  discipline_config: DisciplineRuleValues;
  /** Babak this sport's events inherit. Null for a set-based sport: no clock. */
  period_config: PeriodConfigValues | null;
  /** Ukuran susunan pemain yang diwarisi event cabang ini. Null untuk cabang set. */
  squad_config: SquadConfigValues | null;
  stats: SportStatDef[];
  positions: SportPositionDef[];
  official_roles: SportOfficialRoleDef[];
}

/** A reference option: a format, tiebreaker, draw method, round, sponsor tier. */
export interface CatalogOption {
  key: string;
  label: string;
  description: string | null;
  /** Binds the option to code: {engine} / {comparator} / {strategy} / {size}. */
  meta: Record<string, unknown>;
}

export interface Catalog {
  sports: SportDef[];
  tournament_formats: CatalogOption[];
  tiebreakers: CatalogOption[];
  draw_methods: CatalogOption[];
  knockout_rounds: CatalogOption[];
  sponsor_tiers: CatalogOption[];
}

/**
 * Format configuration of an event (`bracket_config`). Only the hybrid format
 * uses all of it; a league reads the points and tiebreakers.
 */
export interface BracketConfig {
  groups?: number;
  teams_per_group?: number;
  home_away?: boolean;
  legs?: number;
  /**
   * `win_tight`/`lose_tight` are what a win and a loss pay when the match went
   * to the deciding set — volleyball's 3/2/1/0. Equal to win/lose everywhere
   * else, which is what lets the standings read them unconditionally; a
   * category only *defaults* them apart when it publishes
   * `tight_set_points`.
   */
  points?: {
    win?: number;
    draw?: number;
    lose?: number;
    win_tight?: number;
    lose_tight?: number;
  };
  qualification?: {
    top_per_group?: number;
    best_runners_up?: number;
    best_thirds?: number;
  };
  /** Entry round of the knockout stage; omitted = sized from the qualifiers. */
  knockout_start?: KnockoutRound | null;
  /** Play an extra tie between the beaten semifinalists. */
  third_place?: boolean;
  draw_method?: DrawMethod;
  tiebreakers?: Tiebreaker[];
  /**
   * How many Swiss rounds the category plans to play. Null/omitted = derive it
   * from the field (ceil(log2(teams)), at least 3) — which is why the form
   * shows the derived number as a *placeholder* rather than writing it in.
   */
  swiss_rounds?: number | null;
}
export type EventStatus =
  | "draft"
  | "open"
  | "registration_closed"
  | "ongoing"
  | "finished"
  | "cancelled";
export type TeamStatus = "pending" | "approved" | "rejected" | "disqualified" | "withdrawn";

export type MatchStatus = "scheduled" | "ongoing" | "finished" | "cancelled";

export interface MatchTeamRef {
  id: string;
  name: string;
  logo_url: string | null;
  /**
   * What prints under the name on a fixture card — the club a badminton pair
   * represents, the school a squad is from. Values only, already joined to the
   * schema and deduplicated by the server (RegistrationForm::scheduleTags), so
   * a card renders the list it is handed and never matches answers to fields
   * itself.
   *
   * Empty for an event that ticked nothing, which is most of them. Optional on
   * the wire so a cached payload from before this existed still parses.
   */
  tags?: string[];
  /**
   * Same as `tags`, but printed on bracket cards instead of fixture cards —
   * a separate flag (RegistrationForm::bracketTags, `in_bracket`), since a
   * bracket slot has even less room than a fixture row.
   */
  bracket_tags?: string[];
}

/**
 * Which side of a double-elimination draw a fixture sits on, plus the
 * third-place play-off — which reuses this column to mark itself apart from the
 * final it shares a round with.
 */
export type BracketSide = "winners" | "losers" | "grand_final" | "third_place";

/**
 * Stage of a hybrid event; null for the single-stage formats.
 *
 * `playoff` belongs to neither stage and to every format that has a table: it
 * is a decider, played only to separate two teams no criterion could, and the
 * stage is exactly what keeps its result out of the standings it settles.
 *
 * `swiss` is stamped on every Swiss fixture — not left null — because a round
 * is built, and torn off, one at a time: it is what tells one round from the
 * league fixtures a category could also hold.
 */
export type MatchStage = "group" | "knockout" | "playoff" | "swiss" | null;

export interface Match {
  id: string;
  stage: MatchStage;
  round: number;
  group_name: string | null;
  bracket: BracketSide | null;
  order: number;
  /** Leg of a home & away tie (1 or 2). */
  leg: number;
  /**
   * Nomor partai di dalam kategorinya — "P12" di bagan dan kartu jadwal. Satu
   * slot bracket yang timnya belum ada tidak punya apa pun untuk dirujuk tanpa
   * ini, dan itulah cara organizer menulis jadwal pertandingan.
   *
   * Diturunkan di server dari urutan (stage, round, order), **tidak pernah
   * disimpan**: kolom tersimpan jadi penulis kedua yang menyimpang begitu
   * bracket di-generate ulang. Null berarti pintu yang menjawab tidak
   * menempelkannya — kartu mencetak "TBD" seperti sebelumnya.
   */
  match_no: number | null;
  /**
   * Apa yang dicetak di sisi yang masih kosong — "Pemenang P5", "Kalah P2".
   * Dirangkai di server, bukan dengan mengirim nomor mentah lalu membiarkan
   * kartu menjodohkan slot dengan pengumpannya: panah bracket milik
   * `ScheduleService`, dan salinan kedua akan berselisih tepat di bracket
   * ganjil yang jadi alasan fitur ini ada.
   *
   * Null berarti tidak ada yang bisa dikatakan — sisinya sudah berisi tim
   * (namanya jawaban yang lebih baik), laga liga, atau sisi kosong sebuah bye.
   * Null itulah yang membuat tiap permukaan tetap memakai katanya sendiri
   * ("TBD", "Bye").
   */
  home_source: string | null;
  away_source: string | null;
  home_team: MatchTeamRef | null;
  away_team: MatchTeamRef | null;
  home_team_id: string | null;
  away_team_id: string | null;
  home_score: number | null;
  away_score: number | null;
  /** Penalty shootout — only set on a knockout tie that ended level. */
  home_penalty: number | null;
  away_penalty: number | null;
  /** Per-set scores for set-based sports; null for goal-based sports. */
  sets: { home: number; away: number }[] | null;
  /**
   * The partai a squad tie is played over. Present only for a category that
   * uses them, in which case home/away_score above is how many each side won
   * and `sets` is null — a tie has no single run of sets.
   */
  rubbers?: MatchRubber[];
  status: MatchStatus;
  /** True once the result is confirmed (counts toward standings/bracket). */
  confirmed: boolean;
  scheduled_at: string | null;
  venue: string | null;
  /**
   * Catatan bebas organizer tentang laga ini — "dipindah ke lapangan 2", "WO
   * karena tim tamu tidak hadir". Terbit juga ke halaman publik, yang merender
   * barisnya **hanya** saat terisi; null berarti tidak ada catatan, bukan blok
   * kosong. Nullable, bukan opsional, alasan yang sama dengan `clock` di bawah.
   */
  notes: string | null;
  /**
   * Tautan siaran laga ini (YouTube, TikTok, Instagram, apa pun). Per laga,
   * bukan per event: turnamen menjalankan empat lapangan sekaligus dan
   * masing-masing punya channel sendiri.
   *
   * Sudah dijamin `http`/`https` oleh server (`SafeUrl`) — itulah yang membuat
   * ia boleh dipasang sebagai href. Klien **tidak** boleh menambahkan skema
   * sendiri kalau suatu saat nilainya terlihat telanjang: itu penulis kedua
   * atas aturan yang sama, dan yang menyimpang adalah yang mengirim pengunjung
   * ke origin kita sendiri.
   */
  stream_url: string | null;
  /**
   * Babak & jam yang sedang berjalan, atau null saat laga ini tidak berjam —
   * cabang berskor set dan tie beregu. **Nullable, bukan opsional**: `?` membuat
   * komponen yang lupa mengoper prop-nya lolos review diam-diam, alasan yang
   * sama yang sudah tertulis untuk `bans`/`sport` di `PublicMatchCard`.
   */
  clock: MatchClock | null;
}

/**
 * Jam pertandingan sebagaimana server menerbitkannya.
 *
 * Yang dikirim adalah *anchor*, bukan menit: `elapsed_seconds` benar **pada**
 * `server_time`, dan klien yang menampilkannya harus menambahkan waktu yang
 * lewat sejak itu sendiri (`clockSeconds()` di `lib/match-clock.ts`). Karena itu
 * `server_time` ikut di blok ini — laptop venue yang jamnya meleset empat menit
 * akan menampilkan menit yang salah kalau ia memakai `Date.now()` mentah.
 */
export interface MatchClock {
  /** Babak yang sedang berjalan; null = belum dimulai. */
  period: number | null;
  /** Berapa babak seluruhnya — batas atas tombol "babak berikutnya". */
  periods: number;
  /** "Babak" / "Kuarter", kata yang mendahului nomornya. */
  label: string;
  /** Durasi satu babak, dipakai sebagai offset presentasi babak ke-2 dst. */
  period_minutes: number;
  /** Detik yang sudah berjalan **di babak ini**, benar pada `server_time`. */
  elapsed_seconds: number;
  running: boolean;
  /** Jam server saat payload ini dibuat, untuk koreksi skew. ISO-8601. */
  server_time: string;
}

/** Aksi yang bisa dikirim ke endpoint jam. */
export type MatchClockAction = "start" | "pause" | "resume" | "advance" | "reset";

/** What one entrant of a category is. */
export type ParticipantType = "single" | "double" | "team";

/** A row of a category's partai template. */
export interface RubberFormatRow {
  label: string;
  type: "single" | "double";
}

/**
 * One partai of a squad tie: "Ganda Putra — Dimas/Ammar vs Ucang/Devan,
 * 21-16 / 22-20". home/away_score are sets won in this partai.
 */
export interface MatchRubber {
  id: string;
  match_id: string;
  order: number;
  label: string;
  type: "single" | "double";
  home_player_ids: string[];
  away_player_ids: string[];
  /** Lineup names, when the rosters were loaded alongside. */
  home_players: string[] | null;
  away_players: string[] | null;
  sets: { home: number; away: number }[] | null;
  home_score: number | null;
  away_score: number | null;
  status: "scheduled" | "finished" | "walkover";
}

/**
 * The team sheet a manager hands in before kick-off, and the referee signs off.
 *
 * `draft` and `rejected` are the editable pair — a sheet sent back is meant to
 * be fixed and sent again. Never derive that from `status` on a screen; the
 * server publishes `editable` precisely so three surfaces cannot disagree about
 * what the fourth status means.
 */
export type MatchLineupStatus = "draft" | "submitted" | "approved" | "rejected";

/** Named on the sheet, and on which side of the line the sheet prints them. */
export interface MatchLineupPlayer {
  /** Row id of the sheet entry — not the player's. */
  id: string;
  player_id: string;
  role: "starter" | "substitute";
  sort_order: number;
  /** Flattened in from the roster row, never stored on the sheet. */
  full_name: string | null;
  jersey_number: string | null;
  position: string | null;
}

export interface MatchLineupOfficial {
  id: string;
  team_official_id: string;
  sort_order: number;
  full_name: string | null;
  role: string | null;
  /** Resolved from the sport's catalogue — an admin may rename a role. */
  role_display: string;
}

export interface MatchLineup {
  id: string;
  match_id: string;
  team_id: string;
  team_name: string | null;
  status: MatchLineupStatus;
  status_display: string;
  /** What the manager may still do, answered by the server. */
  editable: boolean;
  /** Why the referee sent it back. Null on every other status. */
  note: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by?: string | null;
  players?: MatchLineupPlayer[];
  officials?: MatchLineupOfficial[];
}

/**
 * Both sheets of one fixture, as the referee reviews them.
 *
 * A side is null when that manager has never opened the editor — the row is
 * created on read, so there is nothing to answer yet. That is not a fifth
 * status, and the screen has to be able to say which team it is still waiting
 * for rather than showing an empty approved-looking card.
 */
export interface MatchLineupsData {
  match: Match;
  event: { id: string; timezone: string | null; sport_type: string | null };
  home: MatchLineup | null;
  away: MatchLineup | null;
}

/** A fixture as the manager's list shows it: the match, plus their own sheet. */
export interface MyTeamMatch extends Match {
  /** Null until the manager first opens the editor — the row is created on read. */
  lineup: MatchLineup | null;
}

/** One pick in the editor's pool — the team's roster, sent whole. */
export interface LineupRosterPlayer {
  id: string;
  full_name: string;
  jersey_number: string | null;
  position: string | null;
}

export interface LineupRosterOfficial {
  id: string;
  full_name: string;
  role: string | null;
}

/** A place in the knockout bracket, e.g. "Juara Grup A" — and who holds it now. */
export interface KnockoutSlot {
  /**
   * Stable identity of the place itself: "A1", "B2", "BR1". This is what a
   * saved plan pairs up, so it survives the standings moving underneath it.
   */
  key: string;
  label: string;
  group: string | null;
  place: number;
  /** Current occupant from the live group table; null until there are results. */
  team: MatchTeamRef | null;
}

/** The bracket as planned, before (or while) the group stage plays out. */
export interface KnockoutPlan {
  bracket_size: number;
  qualifiers: number;
  byes: number;
  /**
   * Group fixtures that exist at all. Zero `pending` is ambiguous on its own —
   * all played, or none scheduled — and only the second blocks the bracket.
   */
  group_matches_total: number;
  group_matches_pending: number;
  /** "manual" once the organizer saved their own draw; "auto" = seeded from the standings. */
  source: "manual" | "auto";
  /**
   * A saved draw that outlived the qualification rules it was made against —
   * it names slots that no longer exist. Reported, never silently repaired:
   * only the organizer knows where those pairings should go now.
   */
  stale: boolean;
  /** Qualifier slots the saved draw places nowhere; blocks activation. */
  unplaced_slots: KnockoutSlot[];
  /** Every qualifier slot, in seed order — the pool the plan editor draws from. */
  slots: KnockoutSlot[];
  ties: {
    order: number;
    home: KnockoutSlot | null;
    away: KnockoutSlot | null;
    /** Kickoff/court booked for this tie before its teams were known. */
    scheduled_at: string | null;
    venue: string | null;
  }[];
}

export interface Standing {
  rank: number;
  team: MatchTeamRef;
  /** Group the team was drawn into (hybrid); null for a single table. */
  group_name: string | null;
  /**
   * The slot the team drew inside its group. Published because the server ranks
   * the lot on it, so a table nobody has played yet reads A1→A4 instead of an
   * order no one chose; null for a category that never ran a pot draw.
   */
  seed_pot: number | null;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  /** The match score, whatever the sport calls it: gol, game, or partai. */
  goals_for: number;
  goals_against: number;
  goal_diff: number;
  /** Games behind a squad tie. Zero elsewhere — see StandingsContext. */
  sets_for: number;
  sets_against: number;
  set_diff: number;
  /** Raw points across every set played. Zero for a goal sport. */
  points_for: number;
  points_against: number;
  points_diff: number;
  /**
   * What the table is ranked on: `match_points` + `adjustment`. Not purely a
   * function of the results, which is why the two parts travel with it.
   *
   * The server owns the arithmetic — adding the parts here instead would be a
   * second reader of one rule, and it would eventually print a table in an
   * order `qualifierSlots()` disagrees with.
   */
  points: number;
  /** What the fixtures alone produced. Buchholz is summed over this, not `points`. */
  match_points: number;
  /**
   * What the organizer's house rules moved this row by ("suporter datang
   * lengkap = +2 poin"), summed over the category's ledger. Signed, and
   * legitimately negative: a sanction the table has to show.
   *
   * Published beside `points` instead of hidden inside it because an 11-point
   * row off three wins provokes a question, and the public table reads this
   * same payload — a ±2 nobody can explain is worse than none at all.
   */
  adjustment: number;
  /**
   * The entries behind that total, oldest first. Published so the number can
   * be explained where it is read — the public table has no ledger to open,
   * and a ±2 nobody can account for is worse than none at all.
   */
  adjustment_notes: { points: number; reason: string }[];
  /** Disciplinary points: 1 per yellow, 3 per red. Lower is better. */
  fair_play: number;
  /**
   * Sum of the points this row's opponents finished on — strength of schedule.
   * Swiss ranks on it because the record alone lies: with every entrant playing
   * a different set of opponents, 3-0 against the bottom of the field is not
   * 3-0 against the top. A bye contributes nothing; there was no opponent.
   */
  buchholz: number;
  /**
   * No criterion could separate this row from its neighbour, so what put it
   * where it is was the lot — the two are owed a decider. Only ever true when
   * the category still ranks on one, since otherwise playing it changes nothing.
   */
  needs_decider: boolean;
}

/**
 * One entry in a category's manual point ledger.
 *
 * Append-and-remove, never a full-list sync: entries accrue across a tournament
 * from several people, so no client ever legitimately holds the whole list. And
 * there is no edit — correcting one means deleting it and typing it again under
 * your own name, so the author on a row is always the author of the statement.
 */
export interface StandingAdjustment {
  id: string;
  team_id: string;
  team_name: string | null;
  /** Signed: +2 for a bonus, -3 for a sanction. Never 0 — the API refuses it. */
  points: number;
  reason: string;
  /** Null once the account is gone; the entry outlives it by design. */
  created_by_name: string | null;
  created_at: string;
}

/**
 * Whether another Swiss round can be built, answered by the server.
 *
 * The client reads this rather than re-deriving the gate, because readiness
 * needs *two* numbers: "0 pending" means either the round is over or no round
 * exists yet, and those are opposite answers. See web/lib/swiss.ts.
 */
export interface SwissState {
  /** Rounds the category intends to play — stored, or derived from the field. */
  rounds_planned: number;
  rounds_created: number;
  last_round: number;
  round_matches_total: number;
  round_matches_pending: number;
  teams: number;
  next_round: number;
  can_add_round: boolean;
  /** Indonesian, ready to show in a tooltip; null when nothing blocks. */
  blocked_reason: string | null;
}

/** A stat column of a sport, as the API hands it to the editors. */
export interface StatColumn {
  key: string;
  label: string;
  short: string;
  /**
   * What the stat means: 'goal' is the scoreline, 'assist' can't exceed it, and
   * 'own_goal' is credited to the **other** side — crossed over by
   * `goalTally()`, never in a component.
   */
  role?: "goal" | "own_goal" | "assist" | null;
  /**
   * Whether this column may be typed below zero — basketball's efisiensi and
   * index are, nothing else is. Read through `statFloor()`, never by key: an
   * admin renames keys from /admin/sports.
   */
  allows_negative?: boolean;
  fair_play_weight?: number;
}

export interface LeaderboardRow {
  rank: number;
  player_id: string;
  player_name: string;
  jersey_number: string | null;
  team_id: string;
  team_name: string;
  stats: Record<string, number>;
}

export interface Leaderboard {
  columns: StatColumn[];
  primary: string;
  rows: LeaderboardRow[];
}

export interface RosterPlayer {
  id: string;
  full_name: string;
  jersey_number: string | null;
}

/** Someone on a team's bench, as the stat editor lists them. */
export interface RosterOfficial {
  id: string;
  full_name: string;
  /** The sport's role key; the label comes from the catalogue. */
  role: string | null;
}

export interface MatchRoster {
  id: string;
  name: string;
  players: RosterPlayer[];
  /** The bench. Cards only — see `card_columns`. */
  officials: RosterOfficial[];
}

export interface MatchStatsData {
  columns: StatColumn[];
  /**
   * The subset of `columns` the bench may be given: the sport's yellow and red.
   *
   * Sent by the server rather than filtered here. The filter *is* the rule about
   * what an official can carry, it is enforced at the write door, and a second
   * copy in the editor is a second answer to it — the shape
   * `effective_payment_method` exists to prevent. Empty means a sport without
   * cards, which is the signal to render no bench block at all.
   */
  card_columns: StatColumn[];
  home_team: MatchRoster | null;
  away_team: MatchRoster | null;
  /** player_id => { stat_key => value } */
  stats: Record<string, Record<string, number>>;
  /** team_official_id => { stat_key => value }. Its own map: separate tables, separate ids. */
  official_stats: Record<string, Record<string, number>>;
}

/**
 * The public read-only view of the same data. Deliberately not `MatchStatsData`:
 * nothing here is editable, so it carries no roster — only the players who
 * recorded something, with their tally attached.
 */
export interface PublicMatchStatPlayer {
  id: string;
  full_name: string;
  jersey_number: string | null;
  stats: Record<string, number>;
}

/** A bench entry on the public match detail: a jabatan where a player has a shirt. */
export interface PublicMatchStatOfficial {
  id: string;
  full_name: string;
  /** The sport's role key; the label comes from the catalogue. */
  role: string | null;
  stats: Record<string, number>;
}

export interface PublicMatchStatTeam {
  id: string;
  name: string;
  players: PublicMatchStatPlayer[];
  /**
   * The bench entries with a card against them.
   *
   * Its own list rather than players with a type flag: the dialog prints a shirt
   * number beside a player and a jabatan beside a coach, and the bench never
   * carries the goal column the player list is sorted by.
   */
  officials: PublicMatchStatOfficial[];
}

export interface PublicMatchStats {
  columns: StatColumn[];
  home_team: PublicMatchStatTeam | null;
  away_team: PublicMatchStatTeam | null;
}

/**
 * One fixture on its own, as the scoreboard screen reads it.
 *
 * The heading data travels with the match rather than being fetched beside it:
 * the screen is opened cold in a new tab from a link that carries nothing but a
 * match id, so a second request for the event and category names would leave
 * the board blank while it waited. `sport` is the same catalogue entry the
 * event page hands its panels, so the screen names a scoreline the same way
 * they do instead of keeping its own copy of the rule.
 */
export interface PublicScoreboard {
  match: Match;
  event_name: string;
  category_name: string | null;
  /** IANA zone the kickoff is printed in; null falls back to Asia/Jakarta. */
  timezone: string | null;
  sport: SportDef | null;
}

/**
 * One competition inside an event (U17, U19, Woman, …). Format, bracket config,
 * fee and team cap live here — an event may run several at once, each different.
 */
export interface EventCategory {
  id: string;
  event_id: string;
  name: string;
  slug: string;
  /** What one entrant is: a lone player, a pair, or a squad. */
  participant_type: ParticipantType;
  /** Template of partai a squad tie is played over; null unless it uses them. */
  rubber_format: RubberFormatRow[] | null;
  /** Derived server-side — needs the sport, which lives on the event. */
  uses_rubbers: boolean;
  /** Which shape the table takes. Derived server-side for the same reason. */
  standings_context: StandingsContext;
  /**
   * Whether a win here pays less when the match went to the deciding set —
   * volleyball's 3/2/1/0. Derived server-side like the two above, so the form
   * cannot offer the fields on a category whose table never reads them.
   */
  tight_set_points: boolean;
  /** Players an entrant has: 1 tunggal, 2 ganda, null for a squad. */
  roster_size: number | null;
  tournament_format: TournamentFormat;
  /** The engine the format runs on — branch on this, not the format key. */
  engine: FormatEngine | null;
  registration_fee: number;
  max_teams: number | null;
  bracket_config: BracketConfig | null;
  sort_order: number;
  teams_count?: number;
}

export interface SportEvent {
  id: string;
  organization_id: string;
  /**
   * The public URL's first segment. Only present when the event was loaded
   * with its organization — the participant's own payment page needs it to
   * preview a discount code against the public endpoint.
   */
  organization_slug?: string;
  /**
   * The plan this event runs on. `plan_id` is always present so the client can
   * tell "no plan" from "not loaded"; `plan` only when eager-loaded. Every
   * entitlement the dashboard gates on is read from here — see lib/plan.ts.
   */
  plan_id: string | null;
  plan?: PlanSummary;
  /**
   * The rail this event picked. Binds the form; this is what gets saved.
   */
  payment_method: PaymentMethod;
  /**
   * The rail the next buyer will actually meet — the event's choice unless the
   * platform gateway is switched off, which forces every event to manual. The
   * server combines the two rules (PaymentRails::methodFor); never recombine
   * them here, or this screen and the buyer's checkout will disagree.
   */
  effective_payment_method: PaymentMethod;
  /** Whether a "pay again" checkout must show the channel picker before creating a Snap token. */
  requires_payment_channel: boolean;
  name: string;
  slug: string;
  /**
   * The hostname this event is served on, null while it has none.
   *
   * Carries the FULL name even for a platform subdomain; `subdomain` beside it
   * holds just the label, and a non-null one is what says we issued the name
   * rather than the organizer bringing their own.
   */
  custom_domain: string | null;
  subdomain: string | null;
  /**
   * How far the hostname has got. Derived server-side from a certificate on
   * disk (`Event::domainStatus`) — there is no column, so do not recombine one
   * from the timestamps.
   */
  domain_status: DomainStatus;
  /** The last DNS or certbot failure, verbatim. The only clue why it did not take. */
  domain_error: string | null;
  /** The A record an organizer-owned domain must point at. "" disables the feature. */
  domain_server_ip: string;
  /**
   * Unlisted from `/event`, no platform footer on the public page. One server
   * method answers it (`Event::isWhiteLabel`), and `PublicEventResource`
   * publishes the same one.
   */
  white_label: boolean;
  sport_type: SportType;
  /** The sport itself, embedded so the UI needn't look it up. */
  sport: SportDef | null;
  status: EventStatus;
  /**
   * Statuses this event may move to next, straight from the backend's
   * transition table. Empty = terminal (finished or cancelled).
   */
  next_statuses: EventStatus[];
  start_date: string | null;
  end_date: string | null;
  /** The venue's zone. Kickoff times are UTC instants; this is what they mean. */
  timezone: string;
  registration_open: string | null;
  registration_close: string | null;
  /**
   * Whether the door is open right now — status `open` AND inside the window.
   * Derived on the server so the client never recombines the rule itself: it is
   * the same boolean `MyTeamController` enforces, and a second copy here would
   * drift into a form that saves fine but 422s.
   */
  registration_is_open: boolean;
  location_name: string | null;
  location_address: string | null;
  /** Named courts/pitches for scheduling; [] when the organizer set none. */
  courts: string[];
  description: string | null;
  banner_url: string | null;
  /** Competition rules the organizer set, namespaced. {} when never configured. */
  rules_config: EventRulesConfig;
  /**
   * How this event numbers the certificates it issues, e.g.
   * `{SEQ:3}/JUARA/{MONTH_ROMAN}/{YYYY}`. `null` means "inherit the platform
   * default" and is sent raw — never pre-filled with that default, which would
   * freeze today's value into the row the next time the form saves (the same
   * reason `derivedSwissRounds()` is only ever a placeholder). What it produces
   * comes from `previewCertificateNumber()`, never assembled here.
   */
  certificate_number_format: string | null;
  /**
   * Whether the ticket checkout asks the buyer for a phone number, and whether
   * it insists. Always one of the three — the server resolves a legacy or
   * unknown value to `optional` before publishing, so the settings panel and
   * the box office show the state that is actually in force.
   */
  ticket_buyer_phone: TicketPhoneMode;
  /**
   * Documents and custom fields this event collects at registration. Always all
   * four lists; empty ones mean the form asks for nothing extra. Read it through
   * schemaOf() — never branch on the raw shape.
   */
  registration_form: RegistrationFormSchema;
  /** The competitions inside this event; each carries its own format & fee. */
  categories: EventCategory[];
  teams_count?: number;
  /**
   * `null` = unrestricted — an org member (owner/admin/org-level `operator`
   * member), who sees every sub-page this event has. Non-null = the four
   * category booleans an EVENT OPERATOR holds for this event, resolved
   * server-side from who is actually making the request (never recombined
   * client-side). Used to filter the event's own navigation — see
   * `web/lib/event-operator-permissions.ts`.
   */
  viewer_permissions: EventOperatorPermissions | null;
}

/**
 * `events.rules_config`, one column holding several independent rulebooks. The
 * update endpoint merges per namespace, so a form that only knows about one of
 * them can't wipe the rest.
 */
export interface EventRulesConfig {
  discipline?: DisciplineRuleValues;
  clock?: PeriodConfigValues;
  squad?: SquadConfigValues;
  deposit?: DepositConfig;
  registration?: RegistrationRequirementConfig;
}

/** Flat per-event jaminan settings. Absent/0 amount = feature off. */
export interface DepositConfig {
  amount?: number;
  yellow_deduction?: number;
  red_deduction?: number;
}

/**
 * Whether a squad-type entry must carry at least one player / one official
 * before it is accepted. Flat per event, no sport layer to fall back to —
 * same shape as DepositConfig. Singles/doubles entries are unaffected.
 */
export interface RegistrationRequirementConfig {
  require_players?: boolean;
  require_officials?: boolean;
}

/** One team's deposit balance, derived server-side on every read. */
export interface DepositTeam {
  team_id: string;
  team_name: string;
  category_id: string;
  category_name: string | null;
  yellow_count: number;
  red_count: number;
  deduction: number;
  balance: number;
}

/**
 * Security deposit monitoring for one event, across every category in it.
 *
 * `enabled` is false whenever `amount` is 0 (never configured, or cleared),
 * and `teams` is then empty.
 */
export interface EventDeposits {
  enabled: boolean;
  amount: number;
  yellow_deduction: number;
  red_deduction: number;
  teams: DepositTeam[];
}

/**
 * Why a player is barred from a fixture. `second_yellow` is a sending-off for
 * two cautions in one match — a different fact from the accumulation ban, which
 * builds up across the tournament.
 */
export type BanReason = "red_card" | "second_yellow" | "yellow_accumulation";

/**
 * Whether this ban is still to be sat out, or already was.
 *
 * `served` exists so the fixture that discharged a ban can still be read after
 * it has been played — without it the feature goes blank the moment it works,
 * and "nobody was ever banned here" looks identical on screen to "somebody was,
 * and served it right here".
 */
export type BanStatus = "upcoming" | "served";

/**
 * Whether a card was shown to someone on the pitch or on the bench.
 *
 * The two live in separate tables with separate id spaces, so this is what tells
 * a `person_id` apart — never the id alone. Reusing `player_id` for a coach was
 * the alternative and it is the same mistake as printing "Nomor rekening" above a
 * phone number: every surface would read a field lying about what it holds.
 */
export type PersonType = "player" | "official";

/**
 * The identity half every discipline row carries, whoever it is about.
 *
 * `jersey_number` and `role` are the one place the two kinds differ, and both are
 * nullable on both: a player may have no shirt typed, and a sport may define no
 * bench roles. Reading "which one is filled" is how a surface decides what to
 * print beside the name.
 */
export interface DisciplinePerson {
  person_type: PersonType;
  person_id: string;
  person_name: string;
  /** The shirt. Always null for an official — a bench wears no number. */
  jersey_number: string | null;
  /** The sport's role *key*, resolved to a label through the catalogue. Null for a player. */
  role: string | null;
  team_id: string;
  team_name: string;
}

/** One person kept out of one fixture. */
export interface DisciplineBan extends DisciplinePerson {
  reason: BanReason;
  /** Fixtures still owed, counting this one. Same meaning under both statuses. */
  bans_remaining: number;
  status: BanStatus;
}

/**
 * A ban as the manager's team sheet receives it: their own team, this fixture,
 * still to be sat out.
 *
 * A subset of `DisciplineBan` rather than an alias of it, because the server has
 * already answered the two questions that shape it — `team_id`/`team_name` are
 * this team by construction (a manager has no reason to read the opponent's
 * suspensions), and `status` is always "upcoming" (a served ban is history, and
 * history refuses nobody). Aliasing the wider type would invite an editor to
 * filter on fields it can no longer tell apart.
 */
export interface LineupBan {
  person_type: PersonType;
  person_id: string;
  person_name: string;
  jersey_number: string | null;
  role: string | null;
  reason: BanReason;
  /** Fixtures still owed, counting this one. */
  bans_remaining: number;
}

/**
 * Ukuran susunan pemain sebagaimana sudah diselesaikan server untuk satu
 * kategori: default cabang di bawah override event.
 *
 * Bukan `Required<SquadConfigValues>`: `max_players` adalah jumlah keduanya,
 * dihitung sekali di server supaya editor dan API tidak menjumlahkannya
 * masing-masing. `null` di payload berarti cabang ini tidak punya susunan sama
 * sekali — sinyal editor untuk tidak merender batas apa pun, bukan alasan untuk
 * jatuh ke default.
 */
export interface SquadRules {
  starters: number;
  max_substitutes: number;
  max_players: number;
  /** Plafon di kedua pintu, tidak pernah jumlah persis — bangku ofisial opsional. */
  max_officials: number;
}

/**
 * One person's running card tally across the category — a player or someone on
 * the bench, told apart by `person_type`.
 *
 * One type rather than two: the tally, the thresholds and the ban that comes out
 * of them are the sport's rules and know nothing about who carried the card. Two
 * types would be two tables on the same tab that could disagree about what three
 * yellows means.
 */
export interface DisciplineTally extends DisciplinePerson {
  yellow_total: number;
  red_total: number;
  /** Yellows since the last ban was issued — the count that resets. */
  yellow_running: number;
  bans_issued: number;
  bans_served: number;
  bans_remaining: number;
}

/**
 * Card accumulation for one category, derived server-side on every read.
 *
 * `enabled` is false for a sport with no card stat at all (badminton, volleyball
 * — see `tracksDiscipline`), and everything else is then empty.
 */
export interface Discipline {
  enabled: boolean;
  rules: DisciplineRules | null;
  /** Players and bench in one list, told apart by `person_type`. */
  people: DisciplineTally[];
  /**
   * Fixture id => the bans touching it. Includes fixtures already played: see
   * `BanStatus`.
   */
  matches: Record<string, DisciplineBan[]>;
}

/**
 * One step of a category's podium.
 *
 * `place` is published rather than inferred from the array index, because the
 * list is not always three long and not always contiguous in the way an index
 * would suggest: a bracket with no third-place tie stops at two. Reading the
 * index instead would print a bronze medal beside a runner-up the first time a
 * place is missing.
 */
export interface PodiumPlace {
  place: 1 | 2 | 3;
  team: MatchTeamRef;
}

/** A category that has finished, with who stood where. */
export interface CategoryPodium {
  id: string;
  name: string;
  slug: string;
  /**
   * Best first. One to three entries — see `PodiumPlace`. Categories still
   * being decided are absent from the payload entirely rather than carrying an
   * empty list, so this is never empty.
   */
  podium: PodiumPlace[];
}

/** The rules as resolved for a category: sport defaults under event overrides. */
export interface DisciplineRules extends Required<DisciplineRuleValues> {
  /** The sport's own stat keys, so the UI can name a card from its label. */
  yellow_stat_key: string | null;
  red_stat_key: string | null;
}

/** A photo in one of an event's albums. */
export interface EventPhoto {
  id: string;
  /** Album name; null = the event's default album. */
  album: string | null;
  photo_url: string;
  caption: string | null;
  sort_order?: number;
}

export type SponsorTier = string;

export interface EventSponsor {
  id: string;
  name: string;
  logo_url: string;
  website_url: string | null;
  tier: SponsorTier;
  sort_order?: number;
}

export interface Player {
  id?: string;
  full_name: string;
  jersey_number?: string | null;
  position?: string | null;
  /** Optional profile photo (R2/local URL). */
  photo_url?: string | null;
  /** Answers to the event's player_fields, keyed by field key. {} when none. */
  custom_fields?: CustomFieldAnswers;
  /**
   * This player's own documents. Nested rather than a flat list keyed by
   * player_id because a new player has no id yet when the form is assembled.
   */
  documents?: TeamDocument[];
}

/**
 * A player as the public event page sees one.
 *
 * Separate from Player because `custom_fields` means something different on
 * each side: the organizer's screens read a map of every answer to edit it,
 * the public page gets a list of only the answers the organizer published,
 * labels included. Same key, two shapes — so they are two types, and no
 * component can be handed the wrong one without the compiler saying so.
 */
export interface PublicPlayer {
  id?: string;
  full_name: string;
  jersey_number?: string | null;
  position?: string | null;
  photo_url?: string | null;
  /** Published answers only. [] when the organizer marked none public. */
  custom_fields?: PublicAnswer[];
}

/**
 * Someone on a team's bench — pelatih, manajer, ofisial. Not a Player: they
 * never appear in a lineup, a leaderboard, or a roster-size rule.
 */
export interface TeamOfficial {
  id?: string;
  full_name: string;
  /** A key from the sport's official_roles. Null when the sport defines none. */
  role?: string | null;
  photo_url?: string | null;
  /** Answers to the event's team_official_fields, keyed by field key. {} when none. */
  custom_fields?: CustomFieldAnswers;
  /**
   * This official's own documents. Nested rather than a flat list keyed by
   * official_id because a new official has no id yet when the form is assembled.
   */
  documents?: TeamDocument[];
}

/** An official as the public event page sees one — see PublicPlayer. */
export interface PublicTeamOfficial {
  id?: string;
  full_name: string;
  role?: string | null;
  photo_url?: string | null;
  /** Published answers only. [] when the organizer marked none public. */
  custom_fields?: PublicAnswer[];
}

/**
 * One uploaded file. `document_type` is a key from the event's team_documents or
 * player_documents — which of the two it belongs to comes from where the row
 * sits, not from a field on it.
 */
export interface TeamDocument {
  id?: string;
  document_type?: string | null;
  file_name?: string | null;
  file_url: string;
}

export type PaymentStatus = "unpaid" | "paid";

export interface Team extends ManualPaymentFields {
  id: string;
  event_id: string;
  /** The competition category this team is entered in. */
  category_id: string;
  name: string;
  logo_url: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  status: TeamStatus;
  group_name: string | null;
  /** Seeding pot used by a pot-based group draw. */
  seed_pot: number | null;
  registered_at: string | null;
  approved_at: string | null;
  payment_status: PaymentStatus;
  payment_amount: number;
  platform_fee: number;
  /**
   * The discount the participant typed, if any. A snapshot: it keeps reading
   * what was actually charged even after the organizer edits or deletes the
   * code. The net price above is already net of it, so the catalogue price is
   * `net + discount_amount` — the same arithmetic the PDF does.
   */
  discount_code: string | null;
  discount_type: DiscountType | null;
  discount_value: number | null;
  discount_amount: number;
  /** Null on a free registration — no bill, so no document to download. */
  invoice_number: string | null;
  receipt_number: string | null;
  paid_at: string | null;
  midtrans_token: string | null;
  /**
   * Where the manager must transfer, while a manual registration fee is still
   * unpaid. Absent — not null — unless the endpoint eager-loaded the
   * organizer's accounts: "Pendaftaran Saya" deliberately does not, so the
   * number travels only to the page that owes it.
   */
  bank_account?: PublicBankAccount | null;
  /** Answers to the event's team_fields, keyed by field key. {} when none. */
  custom_fields?: CustomFieldAnswers;
  players?: Player[];
  officials?: TeamOfficial[];
  /** The team's own documents — player documents live on their player row. */
  documents?: TeamDocument[];
  event?: SportEvent;
  category?: EventCategory;
}

/**
 * How a payment is collected. `manual` means a super admin has the gateway
 * switched off, so the buyer transfers to the organizer's own bank account and
 * uploads proof — the platform never holds that money and takes no fee.
 */
export type PaymentMethod = "gateway" | "manual";

/**
 * The rail a *ticket order* was taken on. One value wider than `PaymentMethod`:
 * `onsite` is cash handed over at the box office, written paid on the spot and
 * never credited to the wallet.
 *
 * A separate type rather than a wider `PaymentMethod`, because that union also
 * types `EventInput["payment_method"]` — how an event sells online — and
 * `onsite` is never a valid answer there. Widening it would let the event form's
 * rail select offer a value the API refuses.
 */
export type TicketPaymentMethod = PaymentMethod | "onsite";

/** Where a buyer must transfer for a manual payment. */
/** Bank account or e-wallet — see `lib/payout.ts` for how the shared fields read. */
export type PayoutAccountType = "bank" | "ewallet";

export interface PublicBankAccount {
  /** Absent on older payloads; treat a missing one as "bank". */
  account_type?: PayoutAccountType;
  bank_name: string;
  bank_code: string | null;
  account_number: string;
  account_holder: string;
}

/** Columns shared by anything payable — a ticket order or a team registration. */
export interface ManualPaymentFields {
  payment_method: PaymentMethod;
  /**
   * The Midtrans instrument the payment actually settled with (`qris`,
   * `gopay`, `bank_transfer`, …).
   *
   * NOT a second spelling of `payment_channel`: that is the fee group the buyer
   * picked *before* paying, which the gateway fee was computed from, and one
   * channel covers several instruments — `ewallet` carries qris, gopay and
   * shopeepay alike. Null for a manual/onsite/free order, and for anything
   * settled before the column existed.
   */
  payment_type: string | null;
  /** Derived server-side: manual, unsettled, proof uploaded, not yet ruled on. */
  awaiting_verification: boolean;
  payment_proof_url: string | null;
  payment_proof_uploaded_at: string | null;
  /** Unpaid manual orders are cancelled after this and their quota released. */
  payment_deadline_at: string | null;
  rejected_reason: string | null;
  verified_at: string | null;
  /**
   * Who accepted the receipt. Absent — not null — outside the approval log: the
   * server publishes it only where the relation is eager-loaded, so a queue row
   * genuinely does not carry it, and `?` is what says so.
   */
  verified_by?: string | null;
}

/**
 * Fun run — a sport that holds no matches, so none of the competition shapes
 * above apply to it. `isRaceEvent()` in lib/race.ts is the only reader of the
 * `scoring: "none"` that selects it.
 */

/** One sale window of a fun run: Early Bird, Pre Sale, Last Call. */
export interface RacePeriod {
  id: string;
  event_id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  sort_order: number;
  /**
   * Whether this window is in force right now, as the SERVER decided it.
   *
   * Published rather than derived from the two timestamps here, the same
   * reasoning as `effective_payment_method` and `registration_is_open`: two
   * readers of one rule drift, and the drift shows early bird highlighted above
   * a last-call price. `currentPeriod()` reads this and nothing else.
   */
  is_current: boolean;
  /**
   * Whether the window has run out — a different question from `is_current`,
   * which is why both travel. A past window renders greyed and a future one as
   * "mulai 12 Jan", and only one window can ever be current.
   */
  has_ended: boolean;
}

/** This category's price in one window; `price: null` = not sold then. */
export interface RaceCategoryPrice {
  period_id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  /**
   * Null means NOT SOLD in that window — not free, and not inherited. The one
   * place in this shape where an absent value must not read as a default; see
   * the race_category_prices migration.
   */
  price: number | null;
  is_current: boolean;
}

/** A category a fun run sells entries in: Mahasiswa, Umum, 5K. */
export interface RaceCategory {
  id: string;
  event_id: string;
  name: string;
  slug: string;
  description: string | null;
  /**
   * The email domains allowed to enter, lowercase and without the `@`. **`[]`
   * means open to anyone** — the column stores null for that, and the server
   * always publishes an array so there is one shape to read. Matching is
   * exact: `ub.ac.id` does not admit `student.ub.ac.id`.
   */
  email_domains: string[];
  /** Null = unlimited, the convention every quota in this API uses. */
  quota: number | null;
  /** Places held, paid or pending — the reservation, not the paid count. */
  taken: number;
  remaining: number | null;
  is_active: boolean;
  /** Active and with room. NOT "can be entered" — see `current_price`. */
  is_open: boolean;
  /**
   * What a runner would pay this instant, or null when this category is not on
   * sale. **Null is not zero**: zero is a real price (a sponsored run), so a
   * `?? 0` here would make "free" and "not on sale" the same thing.
   */
  current_price: number | null;
  /** Every window with this category's price in it, unsold ones included. */
  price_schedule: RaceCategoryPrice[];
  created_at: string;
}

/**
 * A runner's payment lifecycle. Five values, and `awaiting_verification` is
 * deliberately not among them: a manual entry under review is still `pending`,
 * and the state is derived from the proof columns — see HasManualPayment for
 * why slipping it in here would walk past every by-value guard in the API.
 */
export type RaceEntryStatus = "pending" | "paid" | "cancelled" | "expired" | "refunded";

/** One runner's entry. The fun run counterpart of both Team and TicketOrder. */
export interface RaceEntry extends ManualPaymentFields {
  id: string;
  event_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  gender: string | null;
  birth_date: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  /** Who they are to the runner — "Ibu", "Suami". Free text; see the column. */
  emergency_contact_relation: string | null;
  custom_fields: Record<string, string>;
  /**
   * The same answers, labelled and in the order the form asked them.
   *
   * **Optional** — only the pages that eager-load the event get it. Render THIS
   * and not `custom_fields` above: that map is keyed by schema keys
   * (`status_mahasiswa_uad_umum`), which is the one form a runner reading back
   * their own submission cannot use, and joining the schema on the client would
   * be a second reader of a rule the server owns.
   */
  answers?: { key: string; label: string; value: string }[];
  /**
   * The price snapshot, both halves. Neither is derived from the period row:
   * organizers reprice mid-sale, and a receipt already issued must keep saying
   * what was charged and which window it was bought in.
   */
  period_name: string;
  price: number;
  platform_fee: number;
  /**
   * The discount the participant typed, if any. A snapshot: it keeps reading
   * what was actually charged even after the organizer edits or deletes the
   * code. The net price above is already net of it, so the catalogue price is
   * `net + discount_amount` — the same arithmetic the PDF does.
   */
  discount_code: string | null;
  discount_type: DiscountType | null;
  discount_value: number | null;
  discount_amount: number;
  gateway_fee: number;
  gateway_tax: number;
  service_fee: number;
  /** price + gateway_fee + service_fee — what the runner is actually charged. */
  gross_amount: number;
  /**
   * Everything the runner has actually handed over: this entry plus every
   * settled category move, fees and all.
   *
   * **Optional**, and where it exists it is what a card should print.
   * `gross_amount` above is this entry's own FROZEN bill — the receipt it backs
   * was issued before any move — so a registration that moved category reads
   * its old figure there, beside a category it no longer matches. Never sum the
   * moves on the client: the server owns that arithmetic.
   */
  paid_total?: number;
  /** Null on a free entry, which never had a bill to document. */
  invoice_number: string | null;
  receipt_number: string | null;
  status: RaceEntryStatus;
  paid_at: string | null;
  created_at: string;
  /** Where to transfer. Only while a manual entry is still unpaid. */
  bank_account?: PublicBankAccount | null;
  /**
   * The check-in credential, minted on settlement and never before.
   *
   * **Optional, and the absence is the signal**: an unpaid entry has no code,
   * and the server omits the key rather than sending null — so the proof page
   * renders "aktif setelah lunas" instead of an empty QR frame. A `?? ""`
   * anywhere near this turns "not yet" into "broken".
   */
  qr_code?: string;
  /** Null until BibService::assignNumbers() gives it one, which generating does. */
  bib_number: string | null;
  /**
   * Whether there is an e-BIB to download, answered by the server.
   *
   * Never reassembled from `status`/`bib_number`: a runner can be paid and
   * numbered while the organizer has not printed yet, and a button derived
   * from those two would 404.
   */
  bib_available: boolean;
  /** Null means the sheet was never emailed — printing alone does not send. */
  bib_sent_at: string | null;
  /** Set the instant the desk scans them in. */
  checked_in_at: string | null;
  /**
   * The refund conversation.
   *
   * Note what is NOT here: a sixth `RaceEntryStatus`. The state is derived from
   * these columns the same way `awaiting_verification` is derived from the proof
   * ones — three backend services guard on `in_array($status, [...])`, so a new
   * value would walk silently past all of them.
   *
   * `can_request_refund` is the SERVER's answer to the question the button asks,
   * published rather than reassembled here: four conditions read twice drift,
   * and the drift looks like a button that submits into a 422. Never recompute
   * it from `status`/`checked_in_at` — that is the `effective_payment_method`
   * bug in another shape.
   */
  can_request_refund: boolean;
  /**
   * Whether this runner may move to another category, answered by the server
   * for the reason `can_request_refund` above gives. Never rebuilt here from
   * `status`/`checked_in_at`: the server also checks for an open move and for a
   * surviving sale window, and a client that guesses would offer a button that
   * submits into a 422.
   */
  can_transfer_category: boolean;
  /**
   * The move they started and have not paid for, if any.
   *
   * **Optional**, because only the pages that eager-load `transfers` get it —
   * the organizer's runner list renders this same type per row and has nothing
   * to say about moves. Null means "loaded, and there is none". Note what is
   * NOT here either: a `RaceEntryStatus` value. See `RaceEntry::hasOpenTransfer()`.
   */
  open_transfer?: {
    id: string;
    to_category: string | null;
    direction: RaceTransferDirection;
    /** The difference owed, never the target category's full price. */
    amount: number;
    /** amount + gateway_fee + service_fee — what the runner actually pays. */
    gross_amount: number;
    status: RaceEntryStatus;
    payment_method: PaymentMethod;
    awaiting_verification: boolean;
    payment_deadline_at: string | null;
    rejected_reason: string | null;
    /**
     * Where to transfer this top-up, on the manual rail only.
     *
     * Its own field rather than the entry's `bank_account` below: that one is
     * gated on the ENTRY being manual and unsettled, and an entry with a
     * top-up outstanding is fully paid — so it is absent exactly when a manual
     * move needs it.
     */
    bank_account: PublicBankAccount | null;
  } | null;
  /**
   * The moves that actually happened, oldest first. Settled only.
   *
   * **Optional** like `open_transfer`, and present for one concrete reason: a
   * settled top-up has its own invoice and receipt, and this list is the only
   * place their numbers are reachable from. The entry's own receipt
   * deliberately does not mention them — it was issued before the move and must
   * keep saying what it said.
   */
  transfer_history?: {
    id: string;
    to_category: string | null;
    direction: RaceTransferDirection;
    amount: number;
    paid_at: string | null;
    /** Null on an even or downward move, which had no bill to document. */
    invoice_number: string | null;
    receipt_number: string | null;
  }[];
  /** Ever asked, decided or not — what makes the history block render. */
  refund_requested: boolean;
  /** Asked and still waiting on the organizer. */
  refund_pending: boolean;
  refund_reason: string | null;
  refund_requested_at: string | null;
  refund_decided_at: string | null;
  /** Null on an approval, where `status` reads `refunded` instead. */
  refund_rejected_reason: string | null;
  /**
   * How far the money has travelled back, when the refund owes a transfer.
   *
   * `queued` = waiting on flo-event, `with_organizer` = flo-event paid the
   * organizer, `forwarded` = the organizer sent it on. Absent or null when no
   * transfer is owed at all (a free entry, the manual rail, or a credit
   * reversed before it was released) — the panel keeps its generic wording
   * there rather than claiming a transfer nobody owes.
   */
  refund_transfer?: {
    stage: "queued" | "with_organizer" | "forwarded";
    forwarded_at: string | null;
  } | null;
  category?: { id: string; name: string; slug: string };
  event?: {
    id: string;
    name: string;
    slug: string;
    start_date: string | null;
    location_name: string | null;
  };
  documents?: {
    id: string;
    document_type: string | null;
    file_url: string;
    file_name: string | null;
  }[];
}

/** Shared by every "start a payment" response. */
export interface PaymentStart {
  snap_token: string | null;
  redirect_url: string | null;
  mock: boolean;
  payment_method: PaymentMethod;
  /** Present only when `payment_method` is `manual`. */
  bank_account: PublicBankAccount | null;
}

export interface RegisterTeamResult extends PaymentStart {
  team: Team;
}

export interface RegisterRaceEntryResult extends PaymentStart {
  entry: RaceEntry;
}

/**
 * Which way the difference runs on a category move.
 *
 * `up` = the runner owes the difference and the move waits for it; `down` = it
 * comes back to them through the refund-payout queue and the move applies at
 * once; `even` = two categories at one price, settled on the spot. The amount
 * beside this is ALWAYS positive — this is what gives it a sign, the shape
 * `wallet_transactions` uses for `amount`/`type`.
 */
export type RaceTransferDirection = "up" | "down" | "even";

/** One category the runner could move to, with what it would cost them. */
export interface RaceTransferOption {
  category: { id: string; name: string; slug: string; remaining: number | null };
  direction: RaceTransferDirection;
  /** The difference, always positive — `direction` carries the sign. */
  amount: number;
  /** The target category's price in the entry's own sale window. */
  to_price: number;
  /** Everything already handed over, this entry plus every settled move. */
  paid_before: number;
  /** The entry's window, not today's — the prices above are that window's. */
  period_name: string;
}

/**
 * What the transfer panel reads.
 *
 * `options` is empty when `can_transfer` is false, and a category that fails
 * any guard is ABSENT rather than listed with an error — the runner cannot act
 * on "full" or "not sold in your window" beyond picking something else. Built
 * from the same quote the create endpoint uses, so nothing is offered here and
 * refused at the till.
 */
export interface RaceTransferOffer {
  can_transfer: boolean;
  paid_so_far: number;
  current_category_id: string;
  options: RaceTransferOption[];
}

/** One category move, as the runner's panel and the organizer's queue read it. */
export interface RaceTransfer {
  id: string;
  from_category: string | null;
  to_category: string | null;
  period_name: string;
  from_price: number;
  to_price: number;
  paid_before: number;
  direction: RaceTransferDirection;
  amount: number;
  gateway_fee: number;
  gateway_tax: number;
  service_fee: number;
  gross_amount: number;
  status: RaceEntryStatus;
  payment_method: PaymentMethod;
  /** Derived from the proof columns, never a `status` value. */
  awaiting_verification: boolean;
  payment_proof_url: string | null;
  payment_deadline_at: string | null;
  rejected_reason: string | null;
  /** Null on an even or downward move, which has no bill to document. */
  invoice_number: string | null;
  receipt_number: string | null;
  paid_at: string | null;
  created_at: string;
  /** Where to transfer, only while this top-up is still owed. */
  bank_account: PublicBankAccount | null;
}

export interface StartRaceTransferResult extends PaymentStart {
  transfer: RaceTransfer;
  entry: RaceEntry;
}

/**
 * Reopening payment for a move that was started and left unpaid.
 *
 * No `entry` — nothing about the registration changed, which is the whole point
 * of the quota ordering: the runner is still in their original category until
 * this settles. `payment_method` may differ from what the move was created on:
 * a gateway that went down since lands this on `manual` with a bank account,
 * and the server rewrites the row to match. Read it from here, never from the
 * state the page was already holding.
 */
export interface PayRaceTransferResult extends PaymentStart {
  transfer: RaceTransfer;
}

/** What the public fun run page reads: what is on sale, and the windows. */
export interface PublicRaceOffer {
  categories: RaceCategory[];
  periods: RacePeriod[];
  /**
   * The window in force, or null. Published separately from the `is_current`
   * flags so the page can tell "nothing is open" from "this category has no
   * price in the open window" — two different sentences, and only the server
   * can tell them apart.
   */
  current_period: RacePeriod | null;
}

export interface PayRegistrationResult extends PaymentStart {
  team: Team;
}

export interface PublicEvent {
  id: string;
  name: string;
  slug: string;
  sport_type: SportType;
  /** The sport itself, embedded so the UI needn't look it up. */
  sport: SportDef | null;
  status: EventStatus;
  start_date: string | null;
  end_date: string | null;
  /** The venue's zone. Kickoff times are UTC instants; this is what they mean. */
  timezone: string;
  registration_open: string | null;
  registration_close: string | null;
  /**
   * Whether a visitor may sign up right now — the window AND the plan's
   * `online_registration`. Narrower than the identically named field on
   * `SportEvent`, which answers only about the window because the organizer's
   * own entry door is ungated.
   *
   * Merged on the server (Event::registrationIsPubliclyOpen) so the client never
   * recombines it: the register endpoint enforces the pair, and a copy here that
   * read only the window is exactly what put a live "Daftar" button on an event
   * whose plan refuses the form. There is no `plan` on this payload to
   * re-derive it from, on purpose.
   */
  registration_is_open: boolean;
  /**
   * Whether this event has a public registration form at all — the plan's
   * `online_registration` on its own, without the window.
   *
   * Pairs with the flag above because the two closures read differently to a
   * visitor: a closed window is worth saying ("Pendaftaran ditutup"), an event
   * that never offered the form is not — nothing was closed, and naming a door
   * that does not exist only raises a question.
   */
  online_registration_enabled: boolean;
  /**
   * This event presents itself as its own site: no "Didukung flo-event"
   * back-link, no platform footer, and it is not listed in `/event`.
   *
   * Derived server-side from the live hostname (`Event::isWhiteLabel`) — there
   * is no column for it, so there is no second fact to drift. Do NOT recombine
   * it from the host the page is served on: the `/{org}/{event}` URL still
   * resolves for a white-labelled event, and it has to be white-labelled there
   * too.
   */
  white_label: boolean;
  location_name: string | null;
  location_address: string | null;
  description: string | null;
  banner_url: string | null;
  /**
   * What the registration form asks for. The schema is public because the public
   * form has to render it; the answers deliberately are not — no custom_fields
   * anywhere on PublicTeam.
   */
  registration_form: RegistrationFormSchema;
  /** The competitions inside this event; each carries its own format & fee. */
  categories: EventCategory[];
  tickets_on_sale: boolean;
  /**
   * The shape of the buyer form, like `registration_form` above it: the public
   * checkout renders its phone field from this, and the server enforces the
   * same answer when the order is written. Not on `PublicEventListItem` — a
   * catalogue card has no form to shape.
   */
  ticket_buyer_phone: TicketPhoneMode;
  organization: { name: string | null; slug: string | null; logo_url: string | null };
  sponsors?: EventSponsor[];
  photos?: EventPhoto[];
  approved_teams_count: number;
  approved_teams?: PublicTeam[];
  /** Whether checkout must show the payment-channel picker before creating a Snap token. */
  requires_payment_channel: boolean;
}

/** Public organizer profile — the outward-facing subset of Organization. */
export interface PublicOrganization {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  banner_url: string | null;
  description: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  social_links: SocialLinks;
  published_events_count: number;
}

/** One row of the public event catalog — a trimmed PublicEvent, no relations. */
export interface PublicEventListItem {
  id: string;
  name: string;
  slug: string;
  sport_type: SportType;
  sport: SportDef | null;
  status: EventStatus;
  start_date: string | null;
  end_date: string | null;
  location_name: string | null;
  banner_url: string | null;
  /** How many competitions run inside this event. */
  categories_count?: number;
  /** Cheapest / dearest category fee, for the "mulai Rp …" card label. */
  registration_fee_min?: number;
  registration_fee_max?: number;
  /** Window AND plan entitlement, same as `PublicEvent` — the card's pill has
   *  to agree with the page it links to. */
  registration_is_open: boolean;
  approved_teams_count: number;
  tickets_on_sale: boolean;
  organization: { name: string | null; slug: string | null; logo_url: string | null };
}

export interface PublicTeam {
  id: string;
  name: string;
  logo_url: string | null;
  /**
   * The competition this squad entered. Already public — it is the slug the
   * schedule, standings and leaderboard are addressed by — and it is what tells
   * the roster dialog whether it is showing a squad, a pair or a lone player.
   */
  category?: {
    id: string;
    name: string;
    slug: string;
    participant_type: ParticipantType;
  } | null;
  /** Which group they were drawn into. Null outside a hybrid category. */
  group_name?: string | null;
  /**
   * Published team_fields answers meant for the compact squad-list card —
   * `show_on_card` fields only. Separate from `custom_fields` below because a
   * card has one line of room and the roster dialog has a whole panel; see
   * App\Support\RegistrationForm's class docblock.
   */
  card_fields?: PublicAnswer[];
  /** Published team_fields answers for the roster dialog — `show_in_detail` fields. */
  custom_fields?: PublicAnswer[];
  players?: PublicPlayer[] | null;
  officials?: PublicTeamOfficial[] | null;
}

// ---- Tickets & payment (Phase 3) ----

export type TicketOrderStatus = "pending" | "paid" | "cancelled" | "refunded";

/**
 * Whether a ticket category sells by the day, and how.
 *
 * - `none` — one ticket, the whole event. What every category was before.
 * - `per_day` — the buyer picks days and pays one price per day.
 * - `pass` — one price, every day the category sells.
 *
 * The only thing anything may branch on; never infer it from whether `days`
 * happens to be non-empty. All the branching lives in lib/tickets.ts.
 */
export type TicketDayMode = "none" | "per_day" | "pass";

/**
 * What a ticket checkout does with the buyer's phone number — `Event`'s
 * `TICKET_PHONE_MODES`, per event and not per category: one basket has one
 * buyer form, so two categories in it cannot answer this differently.
 *
 * Read it through `ticketPhoneMode()`; the three states are one value read with
 * two operators (shown at all / refused when empty), and no component may
 * re-derive either half.
 */
export type TicketPhoneMode = "off" | "optional" | "required";

/** One day a category sells, with that day's own capacity. */
export interface TicketCategoryDay {
  event_date: string;
  /** Null = inherit the category's quota. */
  quota: number | null;
  sold: number;
  remaining: number | null;
}

export interface TicketCategory {
  id: string;
  event_id: string;
  day_mode: TicketDayMode;
  name: string;
  description: string | null;
  price: number;
  quota: number | null;
  sold: number;
  remaining: number | null;
  sale_start: string | null;
  sale_end: string | null;
  benefits: string[];
  is_transferable: boolean;
  is_active: boolean;
  is_on_sale: boolean;
  /** The dates on sale. Empty for a `none` category, and for any endpoint that forgot to load them. */
  days?: TicketCategoryDay[];
  created_at?: string;
}

export interface Ticket {
  id: string;
  qr_code: string;
  holder_name: string | null;
  /** Which day this QR admits its holder; null when the category has no days. */
  event_date: string | null;
  is_used: boolean;
  used_at: string | null;
  category?: { id: string; name: string };
}

export interface TicketOrder extends Omit<ManualPaymentFields, "payment_method"> {
  /** Three rails here, not two — see TicketPaymentMethod. */
  payment_method: TicketPaymentMethod;
  id: string;
  event_id: string;
  buyer_name: string;
  buyer_email: string;
  buyer_phone: string | null;
  /** Paid units — what `total_price` is `unit_price` times. For a pass this is NOT the number of QRs. */
  quantity: number;
  /** People. Differs from `quantity` for a per-day order (seats x days) and a pass (paid once). */
  seats: number;
  /** Snapshot of the days this order bought; null for a dateless one. */
  event_dates: string[] | null;
  unit_price: number;
  total_price: number;
  platform_fee: number;
  /** What the buyer is actually charged, on top of total_price. Zero for manual transfer. */
  gateway_fee: number;
  gateway_tax: number;
  service_fee: number;
  gross_amount: number;
  /** Null on a free order — no bill, so no document to download. */
  invoice_number: string | null;
  receipt_number: string | null;
  status: TicketOrderStatus;
  paid_at: string | null;
  created_at?: string;
  /** Where to transfer. Only sent while a manual order is still unpaid. */
  bank_account?: PublicBankAccount | null;
  category?: { id: string; name: string };
  event?: {
    id: string;
    name: string;
    start_date: string | null;
    end_date: string | null;
    location_name: string | null;
  };
  tickets?: Ticket[];
}

export interface PurchaseResult extends PaymentStart {
  order: TicketOrder;
}

/**
 * One page of an event's buyer list, with the totals and the dropdown options
 * that page needs.
 *
 * Not a bare `Paginated<TicketOrder>`: `summary` is computed over the whole
 * filtered set rather than the rows on screen (a per-page sum would change as
 * the organizer pages through), and `categories` are the event's own, so a
 * category that has sold nothing is still selectable.
 */
export interface TicketOrderPage extends Paginated<TicketOrder> {
  summary: { paid_orders: number; sold_tickets: number; revenue: number };
  categories: { id: string; name: string }[];
}

export type ScanResult = "valid" | "used" | "unpaid" | "invalid" | "wrong_day";

/**
 * What a race desk scan can answer — three of the five above, and that is the
 * point rather than an omission.
 *
 * No `wrong_day`: a race is one morning, so there is no second day to be wrong
 * about. The desk's own union, not a reuse of `ScanResult`, so a component
 * written against it cannot be handed a result it has no branch for.
 */
export type RaceScanResult = "valid" | "used" | "unpaid" | "invalid";

/** The name on the bib and nothing that identifies the runner further. */
export interface RaceScanEntry {
  id: string;
  full_name: string;
  category: string | null;
  bib_number: string | null;
  checked_in_at: string | null;
}

export interface RaceScanResponse {
  result: RaceScanResult;
  /** Carried on the refusals too: the desk's next question is always "who?". */
  entry?: RaceScanEntry;
}

/** The desk summary: how many are expected, how many have arrived. */
export interface RaceReport {
  checkin: { total: number; checked_in: number; remaining: number };
  categories: {
    id: string;
    name: string;
    quota: number | null;
    paid: number;
    checked_in: number;
  }[];
}

export interface RaceCheckinPage {
  items: RaceScanEntry[];
  meta: { page: number; last_page: number; total: number };
}

export interface ScanResponse {
  result: ScanResult;
  ticket?: {
    id: string;
    holder_name: string | null;
    category: string | null;
    /** Null for a dateless ticket. Shown on every result, not just wrong_day. */
    event_date: string | null;
    used_at: string | null;
  };
  /**
   * How many tickets this scan actually admitted — 1 normally, the whole party
   * in bulk mode. Counted by the server, never multiplied by the client.
   *
   * Absent on the refusals, which carry `ticket` but write nothing.
   */
  checked_in?: number;
  /**
   * The scanned ticket's order, counted for today: seats now in, and how many
   * it has. A party arriving in two groups reads 20 of 20 on the second scan,
   * not 5 of 20.
   */
  order?: { checked_in: number; total: number };
}

export interface TicketReport {
  finance: {
    /** The whole ticket price — buyer-paid fees sit on top, never inside it. */
    revenue: number;
    paid_orders: number;
    tickets_sold: number;
  };
  checkin: {
    total: number;
    checked_in: number;
    remaining: number;
  };
  categories: {
    id: string;
    name: string;
    price: number;
    quota: number | null;
    sold: number;
    issued: number;
    checked_in: number;
  }[];
  /** Per-day split. Empty when no category sells by the day. */
  by_date: {
    event_date: string;
    issued: number;
    checked_in: number;
  }[];
}

/**
 * One admitted ticket in the check-in log.
 *
 * Its own paginated endpoint rather than a tail on `TicketReport`: the log is
 * the only part of that payload that grows with the gate, and a fixed twenty
 * rows of a two-thousand-person event is neither a summary nor a list.
 */
export interface CheckinEntry {
  id: string;
  holder_name: string | null;
  category: string | null;
  /** Null for a ticket from a category that does not sell by the day. */
  event_date: string | null;
  used_at: string | null;
}

export type CheckinPage = Paginated<CheckinEntry>;

export interface UploadSignResult {
  key: string;
  upload_url: string | null;
  file_url: string;
  mock: boolean;
}

/* ---------------------------------------------------------------------------
 * Wallet & payouts
 *
 * Buyers pay the platform's Midtrans account, so an organizer's share is held
 * in a wallet: pending until the event is over, then available to withdraw.
 * -------------------------------------------------------------------------*/

export interface Wallet {
  id: string;
  organization_id: string;
  balance_available: number;
  /** Held until the next 01:00 WIB has passed. */
  balance_pending: number;
  /** Debited already, sitting in an open payout request. */
  balance_on_hold: number;
  /**
   * The slice of `balance_available` that came from events which have ended,
   * and so may be withdrawn below `rules.minimum_withdrawal`. Derived by the
   * server — never recompute it here, or the two answers will drift.
   */
  balance_minimum_waived: number;
  /** `balance_available` minus the admin fee. The fee is never waived. */
  max_withdrawable: number;
  total_earned: number;
  total_withdrawn: number;
  has_bank_account: boolean;
  has_active_withdrawal: boolean;
  rules: {
    minimum_withdrawal: number;
    admin_fee: number;
  };
}

export type WalletTxType = "credit" | "debit";

export type WalletTxStatus = "pending" | "available" | "cancelled";

export type WalletTxCategory =
  | "ticket_sale"
  | "registration_fee"
  | "race_entry"
  | "race_entry_transfer"
  | "refund"
  | "withdrawal"
  | "withdrawal_reversal"
  | "adjustment";

export interface WalletTransaction {
  id: string;
  event_id: string | null;
  event_name?: string | null;
  type: WalletTxType;
  category: WalletTxCategory;
  status: WalletTxStatus;
  amount: number;
  gross_amount: number;
  fee_amount: number;
  available_at: string | null;
  released_at: string | null;
  description: string | null;
  created_at: string;
}

export interface Paginated<T> {
  items: T[];
  meta: { page: number; last_page: number; total: number };
}

export interface BankAccount {
  id: string;
  organization_id: string;
  account_type: PayoutAccountType;
  /** The bank ("BCA") or the e-wallet provider's label ("GoPay"). */
  bank_name: string;
  bank_code: string | null;
  /** Masked for the organizer; full digits for the super admin who transfers. */
  account_number: string;
  account_holder: string;
  is_primary: boolean;
  created_at?: string;
}

export type WithdrawalStatus = "pending" | "processing" | "completed" | "rejected";

export interface Withdrawal {
  id: string;
  organization_id: string;
  organization_name?: string | null;
  reference: string;
  /** What the organizer receives. */
  amount: number;
  admin_fee: number;
  /** amount + admin_fee — what left the wallet. */
  total_debit: number;
  status: WithdrawalStatus;
  account_type: PayoutAccountType;
  bank_name: string;
  bank_code: string | null;
  account_number: string;
  account_holder: string;
  note: string | null;
  proof_url: string | null;
  transfer_reference: string | null;
  admin_note: string | null;
  processed_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export type RefundPayoutSource = "race_entry" | "team" | "ticket_order";
export type RefundPayoutStatus = "pending" | "completed";

/**
 * Money owed back after a refund, and which of its two hops it waits on.
 *
 * A refund reverses the organizer's wallet credit immediately, but the buyer's
 * money sits in the platform's own Midtrans account — so the transfer out is
 * manual, and this row is what records it. Two hops: the platform pays the
 * organizer (`status`), the organizer forwards to their own participant
 * (`forwarded_at`). The platform never holds the participant's bank details.
 *
 * `awaiting_transfer` / `awaiting_forwarding` come from the SERVER. Never
 * reassemble them from `status` + `forwarded_at` — the same call
 * `can_request_refund` makes, and for the same reason: two readers of one rule
 * drift, and the drift here is a button that submits into a 422.
 */
export interface RefundPayout {
  id: string;
  source_type: RefundPayoutSource;
  source_id: string;
  source_label: string;
  organization_id: string;
  organization_name?: string | null;
  event_id: string | null;
  event_name?: string | null;
  /** Read from the ledger debit, never the category price. */
  amount: number;
  recipient_name: string;
  reason: string | null;
  status: RefundPayoutStatus;
  /** The organizer's own destination, snapshotted. Null when they had none. */
  account_type: PayoutAccountType;
  bank_name: string | null;
  bank_code: string | null;
  account_number: string | null;
  account_holder: string | null;
  /** Hop one: platform → organizer. */
  proof_url: string | null;
  transfer_reference: string | null;
  admin_note: string | null;
  completed_at: string | null;
  /** Hop two: organizer → participant. */
  forwarded_proof_url: string | null;
  forwarded_reference: string | null;
  forwarded_at: string | null;
  awaiting_transfer: boolean;
  awaiting_forwarding: boolean;
  created_at: string;
}

/** A row in the admin's platform-wide payments list. */
export interface AdminPayment {
  id: string;
  kind: "ticket_order" | "team";
  reference: string | null;
  organization_name: string | null;
  event_name: string | null;
  payer: string | null;
  /** What the organizer sells at and gets credited — fees below are the buyer's surcharge on top. */
  amount: number;
  /** Retired plan-tiered cut. Always 0 on new gateway orders; old rows still carry real values. */
  platform_fee: number;
  payment_method: PaymentMethod;
  payment_channel: string | null;
  /** The instrument it settled with; the channel above does not say which. */
  payment_type: string | null;
  gateway_fee: number;
  service_fee: number;
  gross_amount: number;
  status: string;
  paid_at: string | null;
}

export interface AdminWallet extends Wallet {
  organization_name: string | null;
}

/** One group's settled figures in the platform payment breakdown. */
export interface AdminPaymentTotals {
  count: number;
  /** What sellers charge — organizer ticket/registration prices and plan prices. */
  amount: number;
  /** Buyer surcharge on top. `gateway_tax` is already inside this, so it is not published separately. */
  gateway_fee: number;
  service_fee: number;
  /** amount + gateway_fee + service_fee — what payers were actually charged. */
  gross: number;
}

/**
 * Settled money cut by how people paid, for the super admin's dashboard.
 *
 * Counted from the order rows themselves, never from the webhooks that settled
 * them — Midtrans re-delivers notifications, so one payment can be announced
 * several times.
 *
 * `"unknown"` is a real bucket in both breakdowns, covering manual transfers,
 * box-office cash, free orders and anything settled before the column existed.
 * There is no catalogue of instruments to pad either list with: Midtrans names
 * them, so the only list that cannot go stale is what the rows carry.
 */
export interface AdminPaymentStats {
  by_payment_type: (AdminPaymentTotals & { payment_type: string })[];
  /**
   * `label` is the channel's display name, resolved server-side from the same
   * config the checkout picker reads — so the dashboard cannot disagree with
   * what the buyer was shown. The instrument rows above carry no label:
   * Midtrans names those, and there is no catalogue to read one out of.
   */
  by_channel: (AdminPaymentTotals & { payment_channel: string; label: string })[];
  by_source: Record<
    "ticket_order" | "team" | "race_entry" | "event_plan_order",
    AdminPaymentTotals
  >;
  /** The sum of `by_source`, derived server-side so the cards cannot disagree with it. */
  totals: AdminPaymentTotals;
  /**
   * Instruments where Midtrans' real cut is known to run above what we bill
   * the buyer — today just GoPay (~2% of gross vs the 0.7%+PPN we charge).
   * Empty, not padded with zeros, for every instrument without a confirmed
   * real-MDR figure: VA and QRIS-native are believed to have no gap, but
   * "no known gap" and "confirmed zero gap" are different claims.
   */
  mdr_subsidy: {
    payment_type: string;
    count: number;
    gross: number;
    real_mdr_percent: number;
    real_mdr_amount: number;
    billed_gateway_fee: number;
    /** real_mdr_amount − billed_gateway_fee — what the platform absorbs, cross-subsidised by other channels. */
    gap: number;
  }[];
  /**
   * What the PLATFORM itself keeps, as opposed to `totals`/`by_*` which
   * answer "how much money moved" — mostly the organizer's own ticket/
   * registration/entry price. Three parts: the service-fee margin charged on
   * top of every rail, the full amount of plan orders (that money IS
   * platform revenue, not an organizer's), minus the MDR gap absorbed on
   * GoPay (see `mdr_subsidy`). Does NOT include the buyer-paid gateway fee
   * (a pass-through to Midtrans) or the flat wallet withdrawal admin fee (a
   * separate stream charged on a withdrawal, not a payment).
   */
  platform_revenue: {
    service_fee: number;
    /** 0 when `source` is set to anything other than `event_plan_order`. */
    plan_amount: number;
    mdr_gap: number;
    /** service_fee + plan_amount − mdr_gap. */
    net: number;
  };
}

/** A super-admin editable platform rule (payout policy). */
export interface PlatformSetting {
  key: string;
  label: string;
  /** Longer explanation for settings whose blast radius isn't obvious. */
  description: string | null;
  type: "money" | "int" | "bool" | "percent";
  value: number | boolean;
  /** From config/wallet.php or config/payments.php — used when never overridden. */
  default: number | boolean;
  /** Null for `bool` — bounds are meaningless for a switch. */
  min: number | null;
  max: number | null;
  is_overridden: boolean;
}

export interface PlatformSettingsPayload {
  settings: PlatformSetting[];
  /**
   * Organizations with no primary bank account. They cannot be paid at all
   * while the gateway is off, so the admin sees this before flipping it.
   */
  orgs_without_bank_account: number;
}

// ---- Event personnel (referees & match staff) ----

/**
 * Coarse bucket. The job title lives in `role_label`.
 *
 * English because the same two values are the authorization boundary the
 * officiating routes branch on — one vocabulary across PHP, routes and
 * TypeScript, with nothing to map. The labels shown to humans stay Indonesian.
 */
export type EventPersonnelKind = "referee" | "staff";

export interface EventPersonnel {
  id: string;
  event_id: string;
  full_name: string;
  kind: EventPersonnelKind;
  /** The raw column — null when the organizer left it blank. Bind forms here. */
  role_label: string | null;
  /**
   * What a card prints: `role_label`, or "Wasit"/"Staf" when it is empty.
   * Read-only — binding a form to this writes the fallback into a column that
   * was deliberately left empty.
   */
  role_display: string;
  /** What the organizer typed. Blank means this person gets no login. */
  email: string | null;
  /**
   * Whether an account was actually provisioned for that address. Derived from
   * `user_id`, which the API never publishes: an address is what somebody typed,
   * an account is what they can prove.
   */
  has_account: boolean;
  photo_url: string | null;
  sort_order: number;
}

/** A row on the way in. No `id` means create; omitting a row deletes it. */
export interface EventPersonnelInput {
  id?: string;
  full_name: string;
  kind: EventPersonnelKind;
  email?: string | null;
  role_label?: string | null;
  photo_url?: string | null;
}

// ---- Certificates ----

/**
 * A placeable field key, e.g. "recipient_name", "qr", or
 * "custom:player:asal_sekolah" for a question the event's registration form
 * asks. Catalogued by the API — never spelled out in a component.
 */
export type CertificateFieldKey = string;

export interface CertificateFieldDef {
  key: CertificateFieldKey;
  label: string;
  /**
   * The picker's heading: "Data standar", or the registration list the question
   * came from. Sent by the server rather than derived from the key's prefix,
   * because deriving it would be a second reader of a rule only
   * App\Support\TemplateFields states.
   */
  group: string;
}

/** One field placed on a template. x/y are percentages of the background. */
export interface CertificateField {
  key: CertificateFieldKey;
  x: number;
  y: number;
  size: number;
  color?: string;
  align?: "left" | "center" | "right";
  bold?: boolean;
  uppercase?: boolean;
  /**
   * Box width as a percent of page width. Absent means the old behaviour: the
   * text never wraps and may run off the page.
   */
  w?: number;
  /**
   * Box height as a percent of page height — how far down the text may grow.
   *
   * Together with `w` it is what the renderer shrinks a long value into: a name
   * too long for its plate prints at a smaller size instead of wrapping out of
   * it. BOTH are needed, because with no width there is nothing to wrap against
   * and with no height no limit to fit into.
   *
   * Deliberately not a CSS height in the PDF — certificate text has no vertical
   * anchor and always grows downwards from `y`, so a rendered height would add
   * a clipping edge the editor never showed anyone.
   */
  h?: number;
  /** The ID card's older spelling of `w`, accepted so one editor shape serves both. */
  wrap?: number;
}

export interface CertificateTemplate {
  id: string;
  organization_id: string;
  name: string;
  background_url: string;
  orientation: "landscape" | "portrait";
  fields: CertificateField[];
  certificates_count?: number;
  created_at: string;
}

export interface Certificate {
  id: string;
  event_id: string;
  event_name?: string;
  certificate_template_id: string | null;
  certificate_number: string;
  recipient_type: "team" | "player";
  recipient_id: string | null;
  recipient_name: string;
  team_name: string | null;
  /** The team manager's address — teams and players carry no email of their own. */
  recipient_email: string | null;
  award_title: string;
  has_pdf: boolean;
  issued_at: string;
  sent_at: string | null;
}

/**
 * What `POST certificate-number-preview` answers for a format being typed.
 *
 * Every field is the server's answer, including `has_sequence` and
 * `unknown_tokens` — the grammar is spelled once, in
 * App\Support\CertificateNumber, and a copy in the browser would drift into
 * promising a shape the API refuses.
 */
export interface CertificateNumberPreview {
  /** The format actually resolved — the platform default when the field is blank. */
  format: string;
  /**
   * The platform's own scheme, whether or not it is the one in use.
   *
   * The form offers "otomatis dari sistem" and "format sendiri" side by side,
   * and each needs a real number under it before either is chosen — so this is
   * resolved alongside rather than waiting for the field to be cleared. From
   * the server for the same reason `format` is: a literal in the card would
   * drift from `config('certificate.number_format')`.
   */
  default_format: string;
  default_samples: string[];
  /**
   * Three consecutive numbers, not one: a format that forgot `{SEQ}` looks fine
   * on a single sample and looks like what it is on three.
   */
  samples: string[];
  has_sequence: boolean;
  /**
   * How many times the sequence appears. The count and not just the boolean,
   * because two is its own mistake: `parse()` splits on the first, so the
   * second falls through to the literals and prints with its braces intact.
   */
  sequence_count: number;
  /**
   * The sequence token as actually written (`"{SEQ:3}"`), or null when the
   * format has none. It is what the width control displays: a value kept
   * locally would be a second answer to "how wide is the number", and the one
   * on screen is the one people act on.
   */
  sequence_token: string | null;
  /** Token names the catalogue does not know, e.g. `["TAHUN"]`. */
  unknown_tokens: string[];
  tokens: { token: string; description: string }[];
}

export interface CertificateRecipientTeam {
  id: string;
  name: string;
  email: string | null;
  players_count: number;
}

export interface CertificateRecipientPlayer {
  id: string;
  name: string;
  team_id: string;
  jersey_number: string | null;
}

export interface CertificateRecipients {
  teams: CertificateRecipientTeam[];
  players: CertificateRecipientPlayer[];
}

// ---- ID cards ----

/**
 * A placeable field key, e.g. "photo", "name", or "custom:player:asal_sekolah"
 * for a question the event's registration form asks. Catalogued by the API.
 */
export type IdCardFieldKey = string;

export interface IdCardFieldDef {
  key: IdCardFieldKey;
  label: string;
  /** The picker's heading — see CertificateFieldDef.group. */
  group: string;
}

/**
 * One field placed on a card. Two shapes share this type, the way they share one
 * array in the JSON column, and the API refuses any mixture of the two:
 *
 * - text (every key but `photo`) — needs `size`, must not carry `w`/`h`/`fit`/
 *   `radius`. `x` is the point the text aligns *to*, and `size` is
 *   **millimetres**, not points: the card itself is in mm, so "a 5mm name"
 *   survives swapping CR80 for A6 and can be checked with a ruler.
 * - photo (`key: "photo"`) — needs `w`/`h`, must not carry `size`. Here `x`/`y`
 *   are the box's **top-left corner**, not an anchor: a box you resize from a
 *   corner has to stay pinned to one.
 */
export interface IdCardField {
  key: IdCardFieldKey;
  /** Percent of card width. Text: the align point. Photo: the box's left edge. */
  x: number;
  /** Percent of card height. Text: the baseline block's top. Photo: the box's top edge. */
  y: number;
  /** Text only — millimetres of cap height. */
  size?: number;
  color?: string;
  align?: "left" | "center" | "right";
  /**
   * Text only — which edge of the *wrapped block* `y` anchors, not which edge
   * of the first line. Absent means `top`, the renderer's old hardcoded value,
   * so templates written before this field render unchanged.
   *
   * It is what decides where a long name goes: anchored at the top, a one-word
   * name sits high in its plate while a name long enough to wrap grows
   * downwards out of it. New fields start at `middle`.
   */
  valign?: "top" | "middle" | "bottom";
  bold?: boolean;
  uppercase?: boolean;
  /**
   * Text only — wrap width as a percent of card width.
   *
   * Superseded by `w` where both are present, and kept because it is the older
   * of the two: every template already placed means card width by it. A text
   * field that carries `w` is wrapped to its box instead.
   */
  wrap?: number;
  /**
   * Box width as a percent of card width. Required on `photo`/`qr`, optional on
   * text — where it narrows the wrap.
   */
  w?: number;
  /**
   * Box height as a percent of card height. Required on `photo`/`qr`, optional
   * on text.
   *
   * On text it is what the renderer shrinks a long value INTO: with a box, a
   * name too long for its plate comes out at a smaller size rather than wrapping
   * and growing out of it. Absent means no shrinking, which is how every
   * template written before this field keeps rendering exactly as it did.
   */
  h?: number;
  fit?: "cover" | "contain";
  /** Photo only — 0 square, 50 circle. Percent of the box's shorter side. */
  radius?: number;
}

export interface IdCardTemplate {
  id: string;
  organization_id: string;
  name: string;
  background_url: string;
  /** Millimetres. Free-form; the presets in the picker are a UI affordance only. */
  width_mm: number;
  height_mm: number;
  fields: IdCardField[];
  created_at: string;
}

/**
 * One person who can be handed a card.
 *
 * Three tables feed this — players, team officials, event personnel — flattened
 * by IdCardService::recipients() so nothing downstream has to know which. The
 * `type`/`id` pair is what a generate request sends back to pick a subset;
 * `photo_url` is null across all three pools, which is what the initials tile
 * exists for.
 */
export interface IdCardRecipient {
  type: "player" | "official" | "personnel";
  id: string;
  name: string;
  role_label: string;
  team_name: string;
  photo_url: string | null;
}

/**
 * A rendering batch, polled until it settles.
 *
 * Not a row: the batch lives in the shared cache for a day and then is gone, the
 * same lifetime as the zip it points at. `done`/`total` drive the progress bar;
 * `filename` is only informational, since the download endpoint sends its own
 * Content-Disposition.
 */
export interface IdCardBatch {
  batch_id: string;
  status: "queued" | "running" | "done" | "failed";
  total: number;
  done: number;
  filename: string | null;
  error: string | null;
}

/**
 * One page of issued certificates.
 *
 * `meta.total` counts the whole filter, not the page, which is what the
 * bulk-zip button reads to decide whether there is anything to pack.
 */
export type CertificatePage = Paginated<Certificate>;

/**
 * A queued bulk certificate download, polled until its zip is ready.
 *
 * Same shape as IdCardBatch and deliberately its own type rather than an alias:
 * one packs objects that already exist, the other renders them, and the two are
 * free to grow apart.
 */
export interface CertificateBatch {
  batch_id: string;
  status: "queued" | "running" | "done" | "failed";
  total: number;
  done: number;
  filename: string | null;
  error: string | null;
}

/** What the public QR lands on: proof the document is real. */
export interface CertificateVerification {
  certificate_number: string;
  recipient_name: string;
  team_name: string | null;
  award_title: string;
  issued_at: string;
  event: { name: string | null; start_date: string | null };
  organization: { name: string | null; slug: string | null; logo_url: string | null };
}

/**
 * One issued ID card — the row that gives a card's QR something to point at.
 *
 * `has_png` rather than a key or a URL: the object is served through the API
 * (auth + tenant) so the bucket key stays server-side, same as
 * `Certificate.has_pdf`. `sent_at` null means never emailed, which is also what
 * makes a card re-sendable after a failed send.
 */
export interface IdCardIssued {
  id: string;
  event_id: string;
  event_name?: string;
  id_card_template_id: string | null;
  card_number: string;
  recipient_type: IdCardRecipient["type"];
  recipient_id: string | null;
  recipient_name: string;
  role_label: string | null;
  team_name: string | null;
  recipient_email: string | null;
  has_png: boolean;
  verify_url: string;
  issued_at: string;
  sent_at: string | null;
}

/** One page of issued cards. `meta.total` counts the filter, not the page. */
export type IdCardIssuedPage = Paginated<IdCardIssued>;

/**
 * What the card's printed QR lands on: proof the card was issued.
 *
 * Deliberately narrower than the row above — no `photo_url` and no
 * `recipient_email`. The plastic already carries the photo, and this endpoint
 * takes no authentication, so publishing it would make a card number a way to
 * pull participants' headshots.
 */
export interface IdCardVerification {
  card_number: string;
  recipient_name: string;
  role_label: string | null;
  team_name: string | null;
  issued_at: string;
  event: { name: string | null; start_date: string | null };
  organization: { name: string | null; slug: string | null; logo_url: string | null };
}

// ---- e-BIB ----

/** A placeable field key, e.g. "bib_number" or "qr". Catalogued by the API. */
export type BibFieldKey = string;

export interface BibFieldDef {
  key: BibFieldKey;
  label: string;
}

/**
 * One field placed on an e-BIB. Two shapes share this type, the way they share
 * one array in the JSON column, and the API refuses any mixture of the two:
 *
 * - text (every key but `qr`) — needs `size`, must not carry `w`/`h`. `x`/`y`
 *   are the point the text aligns *to*, and `size` is **millimetres**: the
 *   sheet is in mm, so "a 60mm number" survives swapping A5 for A6 and can be
 *   checked with a ruler.
 * - qr (`key: "qr"`) — needs `w`/`h`, must not carry `size`. Here `x`/`y` are
 *   the box's **top-left corner**, not an anchor: a box you resize from a
 *   corner has to stay pinned to one.
 *
 * Unlike IdCardField there is no `fit` or `radius`, and the API refuses both for
 * every key: there is no photo on a bib, `contain` means nothing on something
 * already square, and rounded corners eat the finder patterns a scanner locates
 * the code by.
 */
export interface BibField {
  key: BibFieldKey;
  /** Percent of sheet width. Text: the align point. QR: the box's left edge. */
  x: number;
  /** Percent of sheet height. Text: the block's top. QR: the box's top edge. */
  y: number;
  /** Text only — millimetres of cap height. */
  size?: number;
  color?: string;
  align?: "left" | "center" | "right";
  bold?: boolean;
  uppercase?: boolean;
  /** Text only — wrap width as a percent of sheet width. */
  wrap?: number;
  /** QR only — box width as a percent of sheet width. */
  w?: number;
  /** QR only — box height as a percent of sheet height. */
  h?: number;
}

export interface BibTemplate {
  id: string;
  organization_id: string;
  name: string;
  background_url: string;
  /** Millimetres. Free-form; the presets in the picker are a UI affordance only. */
  width_mm: number;
  height_mm: number;
  fields: BibField[];
  created_at: string;
}

/**
 * One runner who can be handed a bib.
 *
 * One table feeds this, which is why there is no `type` discriminator beside
 * the id — the whole difference from IdCardRecipient. PAID ONLY: an unpaid
 * entry has no `qr_code`, so its sheet would be a race-pack ticket that admits
 * nobody while looking exactly like one that works.
 *
 * `bib_number` may be null on the way in — generating assigns it — and
 * `qr_code` is what the printed QR encodes.
 */
export interface BibRecipient {
  id: string;
  name: string;
  bib_number: string | null;
  category_name: string;
  qr_code: string | null;
  email: string | null;
}

/**
 * A rendering batch, polled until it settles.
 *
 * Not a row: the batch lives in the shared cache for a day and then is gone,
 * the same lifetime as the zip it points at. Its own type rather than an alias
 * of IdCardBatch, the same call CertificateBatch makes.
 */
export interface BibBatch {
  batch_id: string;
  status: "queued" | "running" | "done" | "failed";
  total: number;
  done: number;
  filename: string | null;
  error: string | null;
}

/** One logged-in user with their active device sessions (admin "Sesi Aktif"). */
export interface ActiveSessionDevice {
  id: string;
  device_info: string | null;
  ip_address: string | null;
  login_at: string | null;
}

export interface ActiveSession {
  id: string;
  full_name: string;
  email: string;
  role: string;
  avatar_url: string | null;
  /** Seen within the last few minutes. */
  online: boolean;
  last_seen_at: string | null;
  session_count: number;
  sessions: ActiveSessionDevice[];
}

/** A platform user as seen in the super-admin user-management list. */
export interface AdminUser {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  avatar_url: string | null;
  role: "super_admin" | "user";
  /**
   * Sama lebarnya dengan `AuthUser["default_mode"]`, dan wajib begitu: akun yang
   * dibuatkan undangan petugas lahir dengan `'officiating'` di kolom ini, dan
   * respons `impersonate()` dipakai langsung sebagai user shell — tipe yang
   * menyempit di sini membuat `MODE_HOME[...]` kehilangan satu cabang yang
   * benar-benar dikirim server.
   */
  default_mode: DashboardModeValue;
  is_verified: boolean;
  /**
   * Masih memegang password sementara dari undangan petugas. Dipublikasikan di
   * setiap respons (bukan `whenLoaded`), jadi kartu admin boleh memercayainya.
   */
  must_change_password: boolean;
  email_verified_at: string | null;
  last_seen_at: string | null;
  owned_organizations: { id: string; name: string }[];
  memberships: { organization_id: string; organization_name: string | null; role: string }[];
  managed_teams: { id: string; name: string; event_name: string | null }[];
  /**
   * Pendaftaran fun run yang diajukan akun ini — jejak peserta yang **kedua**,
   * di samping `managed_teams` dan bukan dilipat ke dalamnya: fun run tidak
   * menjual tim, jadi yang dicetak kartunya adalah nama kategori (5K, Umum).
   * Satu daftar dengan dua arti kolom akan mencetak nama kategori di bawah
   * judul "Tim".
   */
  race_entries: {
    id: string;
    category_name: string | null;
    event_name: string | null;
    status: RaceEntryStatus;
  }[];
  /**
   * Event tempat akun ini bertugas sebagai wasit/staf. **Bukan** bagian dari
   * `account_types` — itu diturunkan dari organisasi & tim saja, jadi akun
   * petugas murni terbaca kosong di sana. Inilah satu-satunya yang membedakan
   * "belum ada aktivitas" dari "wasit di dua event".
   */
  officiating: OfficiatingAssignment[];
  /**
   * Jenis akun yang diturunkan server dari jejak user — bukan `default_mode`,
   * yang cuma topi terakhir yang dipakai di switcher dashboard. Bisa keduanya
   * sekaligus, dan kosong untuk akun yang belum melakukan apa pun.
   *
   * Peserta punya **dua** jejak: mendaftarkan tim, atau mendaftar fun run. Yang
   * kedua bukan tambahan belakangan yang opsional — fun run tidak menjual tim
   * sama sekali, jadi tanpa itu pelari yang sudah ikut tiga lomba terbaca
   * "belum ada aktivitas".
   */
  account_types: AccountType[];
}

export type AccountType = "organizer" | "participant";

/**
 * Nilai kolom `users.default_mode` apa adanya.
 *
 * Kembarannya `DashboardMode` di `lib/hooks/use-dashboard-mode` adalah mode yang
 * sedang dilihat (diturunkan dari URL); yang ini nilai yang benar-benar tersimpan
 * di DB. Keduanya memang punya anggota yang sama, dan dipisah supaya file tipe
 * ini tidak mengimpor hook.
 */
export type DashboardModeValue = "organizer" | "participant" | "officiating";

/**
 * Status domain sebuah event. **Diturunkan server**, tidak disimpan sebagai
 * kolom (lihat `Event::domainStatus()`): sebuah kolom status akan menyimpang
 * dari sertifikat yang benar-benar ada di disk begitu ia dihapus atau gagal
 * diperpanjang. Jangan menyusun ulang aturannya di klien.
 */
export type DomainStatus = "none" | "pending" | "active" | "failed";

/**
 * Satu event di daftar lintas-organisasi milik super admin.
 *
 * Sengaja bukan `Event`: daftar ini menyeberangi semua organisasi, jadi tiap
 * baris membawa organisasinya dan tidak membawa konfigurasi per-event (aturan,
 * lapangan, kategori) yang dibaca dashboard organizer.
 */
/**
 * Ketiga fee peserta yang bisa di-override per event. Key-nya sengaja sama
 * dengan key setelan platform di `/admin/settings` **dan** dengan nama
 * kolomnya di `events` — satu ejaan, jadi tidak ada peta yang bisa menyimpang.
 *
 * Fee organizer (`plan_service_fee_amount`) tidak ada di sini dan memang tidak
 * bisa: paket dibeli sebelum event yang akan memakainya ada.
 */
export interface EventServiceFees {
  ticket_service_fee_amount: number | null;
  registration_service_fee_amount: number | null;
  race_entry_service_fee_amount: number | null;
}

export type EventServiceFeeKey = keyof EventServiceFees;

export interface AdminEvent {
  id: string;
  name: string;
  slug: string;
  status: string;
  start_date: string | null;
  end_date: string | null;
  organization?: { id: string; name: string; slug: string };
  plan?: PlanSummary;
  /**
   * Fee platform ke peserta khusus event ini. `null` per key = ikut tarif
   * platform, `0` = event ini tidak menagih fee — dua jawaban berbeda yang
   * wajib tetap bisa dibedakan sampai ke form (lihat `App\Support\ServiceFees`).
   */
  service_fees: EventServiceFees;
  /** Tarif platform yang di-warisi `null` di atas — supaya dialog bisa menyebut angkanya. */
  platform_service_fees: EventServiceFees;
  custom_domain: string | null;
  domain_status: DomainStatus;
  domain_verified_at: string | null;
  domain_certified_at: string | null;
  /** Pesan certbot/DNS apa adanya — satu-satunya petunjuk kenapa aktivasi gagal. */
  domain_error: string | null;
  domain_attempted_at: string | null;
  created_at: string;
}

// ---- Platform counters ----

export interface AdminEventStats {
  total: number;
  /**
   * Turnamen yang belum selesai dan belum dibatalkan — definisi yang sama
   * dengan kuota paket (`isActiveEvent` di `lib/plan.ts`), jadi draf ikut
   * terhitung. Event yang benar-benar sedang dimainkan ada di `ongoing`.
   */
  active: number;
  ongoing: number;
  /** Semua status yang dikenal server hadir, termasuk yang bernilai 0. */
  by_status: Record<EventStatus, number>;
}

export interface AdminStats {
  events: AdminEventStats;
}

// ---- Public page traffic ----

/** One day of a traffic trend. Trends are always gap-free, so `views` may be 0. */
export interface ViewTrendPoint {
  date: string;
  views: number;
  unique_visitors: number;
}

export interface ViewTotals {
  views: number;
  unique_visitors: number;
}

export interface EventViewStats {
  totals: ViewTotals;
  trend: ViewTrendPoint[];
}

/**
 * The platform-wide shape, which carries one thing the per-event and per-org
 * endpoints do not: today's counters.
 *
 * Its own interface rather than `today?:` on EventViewStats, because the field
 * is not optional here — it is simply absent from the other two surfaces, and
 * an optional key would let a page read `stats.today` off one of them and
 * silently render nothing.
 */
export interface AdminViewStats extends EventViewStats {
  today: ViewTotals;
}

export interface OrgEventViews {
  event_id: string;
  name: string;
  slug: string;
  status: string;
  views: number;
  unique_visitors: number;
}

/** Organizer-wide traffic: totals, trend, and a row per event. */
export interface OrgViewStats extends EventViewStats {
  events: OrgEventViews[];
}

export interface OrgViewBreakdown {
  organization_id: string;
  name: string;
  slug: string;
  views: number;
  unique_visitors: number;
  events_count: number;
}

export interface EventViewBreakdown {
  event_id: string;
  name: string;
  slug: string;
  organization_id: string;
  organization_name: string;
  views: number;
  unique_visitors: number;
  /**
   * Today alone, in the venue's zone — resolved server-side by the same
   * EventViewService::today() that stamps the rows. Never derived here: the app
   * runs in UTC while everyone using it lives in WIB, so a date computed in the
   * browser disagrees with the stored one for seven hours every morning.
   */
  views_today: number;
  unique_visitors_today: number;
}

/**
 * One capped page of an admin traffic breakdown.
 *
 * `has_more` is carried alongside the rows rather than inferred from
 * `items.length === limit`: a list whose last page happens to fill exactly
 * would keep offering a "lebih banyak" that returns nothing. The server knows,
 * because it asks for one row more than it returns.
 */
export interface ViewBreakdownPage<T> {
  items: T[];
  has_more: boolean;
}

/**
 * The four independent permission categories an event operator can be given.
 * Mirrors `event_operators.can_*` / `event_operator_invites.can_*` columns —
 * see CLAUDE.md's event-operator pattern. "All access" is never a fifth
 * field, it's all four true.
 */
export interface EventOperatorPermissions {
  can_ticketing: boolean;
  can_scheduling: boolean;
  can_registration: boolean;
  can_documents: boolean;
}

export interface EventOperator extends EventOperatorPermissions {
  id: string;
  event_id: string;
  user: {
    id: string;
    full_name: string;
    email: string;
    /**
     * Decided by the server (`App\Support\Presence`), never derived in the
     * client from `last_seen_at` — see `OnlineBadge`.
     */
    online: boolean;
    last_seen_at: string | null;
  };
  invited_by: string | null;
  created_at: string;
}

export type EventOperatorInviteStatus = "pending" | "accepted" | "revoked" | "expired";

export interface EventOperatorInvite extends EventOperatorPermissions {
  id: string;
  event_id: string;
  email: string;
  status: EventOperatorInviteStatus;
  is_expired: boolean;
  expires_at: string;
  accepted_at: string | null;
  invited_by: string | null;
  created_at: string;
}

/** Unauthenticated preview shown on `/invites/[token]` before login. */
export interface EventOperatorInvitePreview {
  invite: EventOperatorInvite;
  event: {
    id: string;
    name: string;
    banner_url: string | null;
  };
  organization: {
    id: string;
    name: string;
  };
  usable: boolean;
  /**
   * True when this invite still has an unclaimed login behind it — the account
   * was provisioned by `invite()` and nobody has set a password on it yet. The
   * page shows a "create your password" form for that case and a sign-in
   * prompt otherwise.
   *
   * Reports `must_change_password`, not "a user exists", so it never tells an
   * anonymous visitor whether an address is registered here.
   */
  needs_password: boolean;
  email: string;
}

/** One row of `GET my-operator-events` — events this account operates. */
export interface MyOperatorEvent extends EventOperatorPermissions {
  event: {
    id: string;
    name: string;
    banner_url: string | null;
    status: string;
    /**
     * Which rail the event runs, so a landing page can be chosen that exists
     * for it — `operatorLandingHref()` reads it through `hasFixtures()`. Same
     * shape `SportEvent.sport` carries.
     */
    sport: SportDef | null;
  };
  organization: {
    id: string;
    name: string;
  };
}
