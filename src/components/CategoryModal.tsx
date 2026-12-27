import { useState } from 'react';
import { ProductCategory } from '../types';
import { IconRenderer } from './Icons';
import { showToast } from './Toast';
import { generateSlug } from '../utils/slugGenerator';
import { trimWhitespace } from '../utils/sanitizer';
import { useSubmissionLifecycle } from '../hooks/useSubmissionLifecycle';
import { withClientTimeout } from '../utils/fetchWithTimeout';
import { ImageUploadField } from './ImageUploadField';
import { useImageUploadSession } from '../hooks/useImageUploadSession';
import { secureUrl } from '../utils/secureUrl';

interface CategoryModalProps {
  category?: ProductCategory;
  onClose: () => void;
  onSave: (category: ProductCategory) => Promise<void>;
}

const AVAILABLE_ICONS = [
  'shirt',
  'shopping-bag',
  'image',
  'palette',
  'gift',
  'star',
  'heart',
  'zap',
  'layers',
  'package',
  'box',
  'square-rounded',
];

export function CategoryModal({ category, onClose, onSave }: CategoryModalProps) {
  const [formData, setFormData] = useState<ProductCategory>(
    category || {
      id: '',
      name: '',
      description: '',
      icon: 'shopping-bag',
      order: 0
    }
  );

  const { isSubmitting: loading, submittingRef, runSubmission } = useSubmissionLifecycle();
  const imageSession = useImageUploadSession();
  const [uploadingImage, setUploadingImage] = useState(false);

  const handleClose = () => {
    if (uploadingImage) return;
    imageSession.rollback();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || uploadingImage) return;

    if (!formData.name.trim()) {
      showToast('Category name is required', 'error');
      return;
    }

    if (!(formData.icon || '').trim()) {
      showToast('Please select an icon', 'error');
      return;
    }

    try {
      await runSubmission(async () => {
        const { image: _image, ...rest } = formData;
        const image = (formData.image || '').trim();
        const sanitizedData: ProductCategory = {
          ...rest,
          name: trimWhitespace(formData.name),
          description: trimWhitespace(formData.description),
          // '' clears a removed image on update without writing undefined to RTDB.
          ...(image ? { image } : category?.image ? { image: '' } : {}),
        };

        if (!sanitizedData.id) {
          sanitizedData.id = generateSlug(sanitizedData.name);
        }
        await imageSession.saveWith(
          () => withClientTimeout(onSave(sanitizedData), 15000, 'Saving category timed out.'),
          [image],
          [category?.image]
        );
        showToast(category ? 'Category updated successfully' : 'Category added successfully', 'success');
        onClose();
      });
    } catch (error: any) {
      if (error?.name !== 'AbortError') {
        showToast(error, 'error', 'Failed to save category. Please try again.');
      }
    }
  };

  return (
    <div className="fixed inset-0 app-safe-inset bg-black/50 flex items-center justify-center z-[2000] p-2 sm:p-4">
      <div className="bg-white rounded-2xl sm:rounded-3xl shadow-lg w-full sm:max-w-lg max-h-[98vh] sm:max-h-[95vh] flex flex-col overflow-hidden">
        <div className="p-4 sm:p-6 bg-white border-b border-slate-100 flex justify-between items-center z-10 flex-shrink-0">
          <h2 className="text-xl sm:text-2xl font-bold text-navy pr-2">{category ? 'Edit Category' : 'Add New Category'}</h2>
          <button type="button" onClick={handleClose} aria-label="Close" disabled={uploadingImage} className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-full transition flex-shrink-0 disabled:opacity-50">
            <IconRenderer name="x" className="w-5 h-5 sm:w-6 sm:h-6 text-slate-400" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto">
          <div className="p-4 sm:p-6 space-y-4 sm:space-y-6">
            {/* Name */}
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-2">Category Name *</label>
              <input
                type="text"
                value={formData.name}
                onChange={e => setFormData({ ...formData, name: e.target.value })}
                className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:border-navy focus:ring-2 focus:ring-navy/20 outline-none transition"
                placeholder="e.g., T-Shirts, Hoodies, Custom Prints"
              />
            </div>

            {/* Description */}
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-2">Description</label>
              <textarea
                value={formData.description}
                onChange={e => setFormData({ ...formData, description: e.target.value })}
                className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:border-navy focus:ring-2 focus:ring-navy/20 outline-none transition resize-none"
                rows={2}
                placeholder="Brief description of this category"
              />
            </div>

            {/* Icon Selection */}
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-3">Category Icon *</label>
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 sm:gap-3">
                {AVAILABLE_ICONS.map(icon => (
                  <button
                    key={icon}
                    type="button"
                    onClick={() => setFormData({ ...formData, icon })}
                    className={`p-3 sm:p-4 rounded-xl border-2 transition flex items-center justify-center ${
                      formData.icon === icon
                        ? 'border-navy bg-navy/10'
                        : 'border-slate-200 hover:border-navy/50'
                    }`}
                    title={icon}
                  >
                    <IconRenderer name={icon} className="w-5 sm:w-6 h-5 sm:h-6 text-navy" />
                  </button>
                ))}
              </div>
            </div>

            {/* Category image (optional) */}
            <ImageUploadField
              label="Category image (optional)"
              value={formData.image || ''}
              onChange={image => setFormData(prev => ({ ...prev, image }))}
              folder="site-images/categories"
              session={imageSession}
              onBusyChange={setUploadingImage}
              previewAspectClassName="aspect-square max-w-[12rem]"
              hint="Shown instead of the icon where category images are displayed. Square images work best; converted to WebP automatically."
            />

            {/* Order */}
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-2">Display Order</label>
              <input
                type="number"
                value={formData.order}
                onChange={e => setFormData({ ...formData, order: parseInt(e.target.value) || 0 })}
                className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:border-navy focus:ring-2 focus:ring-navy/20 outline-none transition"
                placeholder="0"
                min="0"
              />
              <p className="text-xs text-slate-500 mt-1">Lower numbers appear first (0 = first)</p>
            </div>

            {/* Preview */}
            <div className="p-3 sm:p-4 bg-slate-50 rounded-2xl">
              <p className="text-xs text-slate-600 font-bold mb-3">Preview</p>
              <div className="flex items-center gap-3 p-3 bg-white rounded-lg border border-slate-200">
                {formData.image ? (
                  <img src={secureUrl(formData.image)} alt="" className="h-8 w-8 flex-shrink-0 rounded-lg object-cover" />
                ) : (
                  <IconRenderer name={formData.icon || 'layers'} className="w-5 sm:w-6 h-5 sm:h-6 text-navy flex-shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="font-bold text-navy text-sm line-clamp-1">{formData.name || 'Category Name'}</p>
                  <p className="text-xs text-slate-500 line-clamp-1">{formData.description || 'Category description'}</p>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 pt-4 sm:pt-6 border-t border-slate-200 mt-4 sm:mt-6">
              <button
                type="button"
                onClick={handleClose}
                className="flex-1 px-4 sm:px-6 py-3 rounded-xl border-2 border-slate-200 font-bold text-slate-700 hover:bg-slate-50 transition text-sm sm:text-base"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || uploadingImage}
                className="flex-1 px-4 sm:px-6 py-3 rounded-xl bg-navy text-white font-bold hover:bg-navy-light transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 text-sm sm:text-base"
              >
                {loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <IconRenderer name="save" className="w-4 sm:w-5 h-4 sm:h-5" />
                    <span>{category ? 'Update Category' : 'Add Category'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
