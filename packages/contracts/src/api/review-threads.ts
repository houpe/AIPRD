export interface ReviewThreadMessage {
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  assistantMessageId?: string;
  state?: 'waiting' | 'failed';
}

export interface ReviewThread {
  id: string;
  number: number;
  projectId: string;
  conversationId: string;
  path: string;
  anchor: string;
  label: string;
  resolved: boolean;
  messages: ReviewThreadMessage[];
}

export interface ReviewThreadCreateRequest {
  conversationId?: string;
  path: string;
  anchor?: string;
  label?: string;
  text: string;
  assistantMessageId?: string;
}

export interface ReviewThreadAppendRequest {
  conversationId?: string;
  text?: string;
  assistantMessageId?: string;
}

export interface ReviewThreadStatusRequest {
  resolved: boolean;
}
