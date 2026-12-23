export type Business = {
  id: string; slug: string; name: string; category: string; description: string;
  products_services: string; prices: string; hours: string; address: string;
  payment_methods: string; human_contact: string; objective: string; tone: string;
  phone_number_id: string | null; active: boolean; is_demo?: boolean;
};

export type ChatMessage = { role: "user" | "assistant" | "human"; content: string };
