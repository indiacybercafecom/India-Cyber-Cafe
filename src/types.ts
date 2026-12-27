export type UserRole = 'user' | 'operator' | 'admin';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  phone?: string;
  password?: string;
  role: UserRole;
  disabled?: boolean;
  avatar?: string;
  customAvatar?: boolean;
  address?: OrderAddress;
  authProvider?: 'google' | 'password' | 'email';
  phoneVerified?: boolean;
  profileCompleted?: boolean;
  createdAt: number;
  updatedAt?: number;
  registrationNotified?: any;
  personalDataDeletedAt?: number;
}

export interface ServiceField {
  label: string;
  name?: string;
  type: 'text' | 'email' | 'phone' | 'date' | 'checkbox' | 'select' | 'multiselect' | 'file' | 'textarea';
  options?: string[];
  required?: boolean;
  placeholder?: string;
  help_text?: string;
  accept?: string;
  multiple?: boolean;
}

export interface SubService {
  name: string;
  charge: number;
  originalCharge?: number;
  paymentMethods: string[]; // e.g., ['cash', 'razorpay', 'pay_after_work', 'free']
  gatewayIds?: string[]; // IDs of specific PaymentGateway objects
  fields?: ServiceField[];
  image?: string; // Icon class (imageType 'class'), uploaded WebP image URL, or legacy image/GIF/MP4 link (imageType 'url')
  imageType?: 'class' | 'url'; // 'class' for icon classes, 'url' for uploaded images and GIF/MP4 links
  /** Admin visibility flag. Missing/false = visible. true = hidden from every public surface. */
  hidden?: boolean;
}

export interface Service {
  id: string;
  name: string;
  icon: string;
  iconType?: 'class' | 'url'; // 'class' for icon class names, 'url' for uploaded images and GIF/MP4 links
  description: string;
  fields: ServiceField[];
  subservices: SubService[];
  css?: string;
  /** Admin visibility flag. Missing/false = visible. true = hidden from every public surface. */
  hidden?: boolean;
}

export interface ApplicationNoteAttachment {
  url: string;
  name: string;
}

export interface ApplicationNote {
  id?: string;
  type: 'note' | 'status' | 'reply';
  by: string;
  email: string;
  authorUid?: string;
  authorRole?: UserRole | 'system';
  text: string;
  time: string;
  createdAt?: number | string;
  status?: string;
  attachment?: string;
  attachmentName?: string;
  attachments?: Array<ApplicationNoteAttachment | string>;
  clientReplyId?: string;
  clientRequestId?: string;
}

export interface Application {
  id: string;
  uid: string;
  userId?: string;
  email: string;
  name: string;
  serviceName: string;
  serviceId: string;
  subserviceName?: string;
  charge?: number;
  details: Record<string, any>;
  fileUrl?: string;
  phone?: string;
  status: 'processing' | 'clarification' | 'completed' | 'rejected';
  assignedTo?: string; // operator email (display & legacy fallback)
  assignedToUid?: string; // canonical immutable Firebase Auth UID
  date: string;
  updatedAt?: string;
  paymentMethod?: string;
  originalPaymentMethod?: string;
  paymentStatus?: 'pending' | 'completed' | 'failed' | 'refunded';
  razorpayPaymentId?: string;
  razorpayOrderId?: string;
  razorpayOrderAmountPaise?: number;
  razorpayOrderCreatedAt?: string;
  transactionRef?: string;
  paidAt?: string;
  refundedAt?: string;
  refundAmount?: number;
  lastPaymentError?: string;
  paymentUpdatedBy?: string;
  paymentUpdatedByRole?: string;
  paymentUpdatedAt?: string;
  notes: ApplicationNote[] | Record<string, ApplicationNote>;
}

export interface PaymentGateway {
  id: string;
  type: 'razorpay' | 'paypal' | 'stripe' | 'cashfree' | 'custom';
  name: string;
  active: boolean;
  description: string;
  credentials: Record<string, string>;
}

// Store & Products Section
export interface ProductCategory {
  id: string;
  name: string;
  description: string;
  icon?: string;
  /** Optional uploaded category image (WebP via the central image pipeline). Falls back to `icon` when absent. */
  image?: string;
  order?: number;
}

export interface ProductReview {
  id: string;
  productId: string;
  uid: string;
  userName: string;
  userEmail?: string; // Email of the reviewer
  rating: number; // 1-5
  text: string;
  images?: string[]; // review photo URLs
  date: string;
  helpful?: number; // count of helpful votes
  helpfulBy?: string[]; // array of user IDs who marked as helpful
}

export interface Product {
  id: string;
  name: string;
  /** Admin visibility flag. Missing/false = visible. true = hidden from every public surface. */
  hidden?: boolean;
  permalink: string; // URL-friendly slug based on product name
  productType?: 'physical' | 'virtual';
  digitalResources?: DigitalResource[];
  downloadExpiryDays?: number;
  downloadLimit?: number;
  category: string;
  price: number;
  discountedPrice: number;
  shortDescription: string;
  longDescription: string;
  images: string[]; // array of image URLs
  requiresCustomImage: boolean; // whether user needs to upload custom image
  customImageInstructions?: string;
  turnaroundTime?: string; // e.g., "5-7 business days"
  deliveryCharges?: number;
  inStock: boolean;
  ratings: {
    average: number;
    count: number;
    breakdown?: { [key: number]: number };
  };
  seoTitle?: string;
  seoDescription?: string;
  seoKeywords?: string;
  paymentMethods?: ('online' | 'cod' | 'both')[]; // Payment methods: online (Razorpay), cash on delivery, or both
}

export interface DigitalResource {
  id: string;
  fileName: string;
  label: string;
  url: string;
}

export interface DigitalDownloadResource {
  fileName: string;
  label: string;
  downloadUrl: string;
  expiresAt?: string | null;
  downloadLimit: number;
  downloadsUsed: number;
}

export interface DigitalDownloadGroup {
  productName: string;
  resources: DigitalDownloadResource[];
}

export interface DocumentCategory {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  order?: number;
}

export interface FormDocument {
  id: string;
  name: string;
  description: string;
  category: string;
  previewUrl: string;
  downloadUrl: string;
  fileType: 'PDF';
  thumbnailUrl?: string; // optional uploaded WebP thumbnail (legacy external links still render)
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface OrderItem {
  productId: string;
  productName: string;
  price: number;
  discountedPrice?: number;
  quantity: number;
  customImageUrl?: string; // URL of custom image user uploaded
  specialInstructions?: string;
  productType?: 'physical' | 'virtual';
  downloadExpiryDays?: number;
  downloadLimit?: number;
}

export interface OrderAddress {
  name: string;
  email: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  pincode: string;
  country: string;
}

export interface Order {
  id: string;
  uid?: string; // canonical user ID
  userId?: string; // legacy compatibility
  isGuest?: boolean;
  guestTokenHash?: string;
  email: string;
  items: OrderItem[];
  deliveryAddress: OrderAddress;
  subtotal: number;
  deliveryCharges: number;
  discount?: number;
  total: number;
  paymentMethod: 'razorpay' | 'cash' | 'bank_transfer';
  paymentStatus: 'pending' | 'completed' | 'failed' | 'refunded';
  razorpayPaymentId?: string;
  razorpayOrderId?: string;
  razorpaySignature?: string;
  orderStatus: 'pending' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
  notes: ApplicationNote[];
  createdAt: string;
  updatedAt: string;
  digitalDeliveryStatus?: 'not_required' | 'available' | 'unavailable' | 'revoked';
  digitalEmailStatus?: 'not_required' | 'queued' | 'sent' | 'failed';
  digitalResourceNames?: Array<{ productName: string; fileName: string }>;
  digitalDownloads?: DigitalDownloadGroup[];
}

// Privacy & Consent Management
export interface ConsentPreferences {
  essential: true; // Always true
  analytics: boolean; // Firebase & Google Analytics
  marketing: boolean; // Optional marketing communications
  timestamp: string;
  version: string;
}

export type PrivacyRequestCategory =
  | 'privacy_question'
  | 'data_access'
  | 'data_correction'
  | 'data_deletion'
  | 'consent_withdrawal'
  | 'consumer_grievance'
  | 'personal_data_deletion'
  | 'account_deletion'
  | 'other';

export type PrivacyRequestStatus =
  | 'submitted'
  | 'in_review'
  | 'additional_info_required'
  | 'resolved'
  | 'rejected';

export interface PrivacyRequest {
  id: string;
  category: PrivacyRequestCategory;
  name: string;
  email: string;
  phone?: string;
  referenceId?: string;
  description: string;
  status: PrivacyRequestStatus;
  createdAt: string;
  updatedAt: string;
  adminNotes?: string;
  resolvedAt?: string;
  // Self-service Data & Account Deletion fields (source === 'account_deletion_portal')
  source?: 'account_deletion_portal' | string;
  uid?: string;
  deletionType?: AccountDeletionType;
  deletionStatus?: AccountDeletionStatus;
  progress?: number;
  steps?: Record<string, { label: string; status: AccountDeletionStepStatus; detail?: string; error?: string; order?: number; updatedAt?: string }>;
  attempts?: number;
  lastError?: string;
  completedAt?: string;
}

export type AccountDeletionType = 'personal_data' | 'account';
export type AccountDeletionStatus = 'pending' | 'processing' | 'completed' | 'failed';
export type AccountDeletionStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface AccountDeletionRequestView {
  ticketId: string;
  deletionType: AccountDeletionType;
  deletionStatus: AccountDeletionStatus;
  progress: number;
  steps: Array<{ key: string; label: string; status: AccountDeletionStepStatus; detail: string; order: number }>;
  lastError: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string;
}
