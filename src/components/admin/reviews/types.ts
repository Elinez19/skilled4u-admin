export type ReviewFilter = "all" | "verified" | "pending";
export type ReviewModerationStatus = "verified" | "pending" | "rejected";
export type RatingString = "5" | "4" | "3" | "2" | "1";
export type WouldHireAgainOption = "definitely" | "probably" | "maybe" | "no";

export interface ReviewRecord {
  id: string;
  bookingId?: string | null;
  artisanId?: string;
  clientId?: string | null;
  clientName: string;
  clientAvatar?: string | null;
  artisanName: string;
  serviceTitle: string;
  rating: number;
  comment: string;
  tags?: string[];
  images?: string[];
  wouldHireAgain?: WouldHireAgainOption | null;
  isPublic?: boolean;
  tipAmount?: number;
  artisanReply?: string | null;
  artisanRepliedAt?: string | null;
  status: ReviewModerationStatus;
  createdAt: string;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface ReviewSummary {
  averageRating: number;
  totalReviews: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  wouldHireAgainPercent: number | null;
  topTags: Array<{ tag: string; count: number }>;
}

export interface ReviewFormData {
  editingId: string | null;
  clientName: string;
  artisanName: string;
  serviceTitle: string;
  rating: RatingString;
  status: ReviewModerationStatus;
  comment: string;
}

