/** What a question can be about. The model chooses one of these and nothing else. */
export const INTENTS = {
  room_availability: 'Free rooms and beds', room_price: 'Rent and prices', facilities: 'Facilities', location: 'Address and directions', visit_booking: 'Book a visit', documents: 'Documents to bring', rules: 'House rules', mess_menu: 'Mess menu',
  my_dues: 'My fees and balance', my_receipts: 'My payments and receipts', payment_methods: 'How to pay', raise_complaint: 'Report a problem', complaint_status: 'My complaints', notice: 'Notices', talk_to_staff: 'Contact the office', greeting: 'What you can do', out_of_scope: 'Something else',
  overdue_list: 'Who has not paid', month_expenses: 'Expenses of a month', budget_status: 'Budget', occupancy: 'How full the hostel is',
} as const;
export type Intent = keyof typeof INTENTS;
export const INTENT_NAMES = Object.keys(INTENTS) as Intent[];
export interface Reply {
  text: string; list?: string[];
  links?: { label: string; to: string }[];
  /** Filled in, but not sent. The person checks it and presses Send. */
  form?: { kind: 'visit'; visit: string; room: string } | { kind: 'complaint'; category: string; details: string };
  /** One short question when the assistant is not sure. */
  choices?: { label: string; intent: Intent }[];
}
export interface ChatMessage { id: number; question: string; reply: Reply; lang: 'en' | 'ur' | 'roman'; unhelpful: boolean; at: string }
