import { useState } from 'react';
import { Service, ServiceField, SubService } from '../types';
import { IconRenderer } from './Icons';
import { SelectDropdown } from './SelectDropdown';
import { showToast } from './Toast';
import { motion } from 'motion/react';
import { useSubmissionLifecycle } from '../hooks/useSubmissionLifecycle';
import { withClientTimeout } from '../utils/fetchWithTimeout';

interface ServiceBuilderModalProps {
  service: Service | null;
  onClose: () => void;
  onSave: (service: Service) => void | Promise<void>;
}

export function ServiceBuilderModal({ service, onClose, onSave }: ServiceBuilderModalProps) {
  const [name, setName] = useState(service?.name || '');
  const [icon, setIcon] = useState(service?.icon || 'file-text');
  const [iconType, setIconType] = useState<'class' | 'url'>(service?.iconType || 'class');
  const [description, setDescription] = useState(service?.description || '');
  const [fields, setFields] = useState<ServiceField[]>(service?.fields || []);
  const [subservices, setSubservices] = useState<SubService[]>(service?.subservices || []);
  const [css, setCss] = useState(service?.css || '');
  
  // JSON Mode states
  const [jsonModeMain, setJsonModeMain] = useState(false);
  const [mainFieldsJson, setMainFieldsJson] = useState(JSON.stringify(fields, null, 2));
  const [jsonModeSubs, setJsonModeSubs] = useState<Record<number, boolean>>({});
  const [subFieldsJson, setSubFieldsJson] = useState<Record<number, string>>({});
  
  // Media loading error states
  const [mediaErrors, setMediaErrors] = useState<Record<string, boolean>>({});
  
  // Expanded/collapsed states for sub-services to optimize rendering
  const [expandedSubServices, setExpandedSubServices] = useState<Record<number, boolean>>(
    subservices.length <= 3 ? Object.fromEntries(subservices.map((_, i) => [i, true])) : { 0: true }
  );
  const { isSubmitting: saving, submittingRef, runSubmission } = useSubmissionLifecycle();

  const handleAddField = () => {
    setFields([...fields, { label: '', type: 'text' }]);
  };

  const handleAddSubService = () => {
    const newIndex = subservices.length;
    setSubservices([...subservices, { name: '', charge: 0, paymentMethods: ['razorpay', 'cash'] }]);
    setExpandedSubServices({ ...expandedSubServices, [newIndex]: true });
  };

  const handleToggleJsonModeMain = () => {
    if (!jsonModeMain) {
      // Entering JSON mode
      setMainFieldsJson(JSON.stringify(fields, null, 2));
    } else {
      // Exiting JSON mode - parse JSON
      try {
        const parsed = JSON.parse(mainFieldsJson);
        if (Array.isArray(parsed)) {
          setFields(parsed);
          showToast('✅ Fields updated from JSON', 'success');
        } else {
          throw new Error('Must be an array');
        }
      } catch (error) {
        showToast('❌ Invalid JSON format', 'error');
        return;
      }
    }
    setJsonModeMain(!jsonModeMain);
  };

  const handleToggleJsonModeSub = (index: number) => {
    if (!jsonModeSubs[index]) {
      // Entering JSON mode
      setSubFieldsJson({
        ...subFieldsJson,
        [index]: JSON.stringify(subservices[index].fields || [], null, 2)
      });
    } else {
      // Exiting JSON mode - parse JSON
      try {
        const parsed = JSON.parse(subFieldsJson[index] || '[]');
        if (Array.isArray(parsed)) {
          const newSS = [...subservices];
          newSS[index].fields = parsed;
          setSubservices(newSS);
          showToast('✅ Fields updated from JSON', 'success');
        } else {
          throw new Error('Must be an array');
        }
      } catch (error) {
        showToast('❌ Invalid JSON format', 'error');
        return;
      }
    }
    setJsonModeSubs({ ...jsonModeSubs, [index]: !jsonModeSubs[index] });
  };

  const parseFieldsJson = (value: string): ServiceField[] => {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) throw new Error('Must be an array');
    return parsed;
  };

  const handleMediaError = (key: string) => {
    setMediaErrors({ ...mediaErrors, [key]: true });
  };

  const handleMediaLoad = (key: string) => {
    setMediaErrors({ ...mediaErrors, [key]: false });
  };

  const toggleSubServiceExpanded = (index: number) => {
    setExpandedSubServices({
      ...expandedSubServices,
      [index]: !expandedSubServices[index]
    });
  };

  const handleSave = async () => {
    if (submittingRef.current) return;
    if (!name || !name.trim()) return showToast('Service name is required', 'error');
    if (!description || !description.trim()) return showToast('Service description is required', 'error');

    let fieldsToSave = fields;
    let subservicesToSave = subservices;
    try {
      if (jsonModeMain) fieldsToSave = parseFieldsJson(mainFieldsJson);
      if (Object.values(jsonModeSubs).some(Boolean)) {
        subservicesToSave = subservices.map((subservice, index) => (
          jsonModeSubs[index]
            ? { ...subservice, fields: parseFieldsJson(subFieldsJson[index] || '[]') }
            : subservice
        ));
      }
    } catch (error) {
      showToast('❌ Invalid JSON format', 'error');
      return;
    }

    const newService: Service = {
      id: service?.id || name.toLowerCase().replace(/ /g, '-'),
      name: name.trim(),
      icon,
      iconType,
      description: description.trim(),
      fields: fieldsToSave,
      subservices: subservicesToSave,
      css
    };
    try {
      await runSubmission(async () => {
        await withClientTimeout(Promise.resolve(onSave(newService)), 15000, 'Saving service timed out.');
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        showToast(err, 'error', 'Failed to save service.');
      }
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[2000] flex items-center justify-center p-2 sm:p-4">
      <motion.div 
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-2xl sm:max-w-4xl relative overflow-hidden shadow-2xl flex flex-col max-h-[98vh] sm:max-h-[95vh]"
        style={{ maxHeight: 'calc(100vh - 2rem)' }}
      >
        <div className="p-4 sm:p-6 bg-white border-b border-slate-100 flex justify-between items-center flex-shrink-0 z-10">
          <h3 className="text-xl sm:text-2xl font-bold text-navy">Service Builder</h3>
          <button onClick={onClose} className="p-1.5 sm:p-2 hover:bg-slate-100 rounded-full transition-all">
            <IconRenderer name="x" className="w-5 h-5 sm:w-6 sm:h-6 text-slate-400" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 space-y-6 sm:space-y-8 min-h-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
            <div className="space-y-2">
              <label className="block font-bold text-navy text-sm sm:text-base">Service Name</label>
              <input type="text" className="input-field text-sm" value={name} onChange={e => setName(e.target.value)} placeholder="e.g., Passport Application" />
            </div>
            <div className="space-y-2">
              <label className="block font-bold text-navy text-sm sm:text-base">Icon</label>
              <div className="flex gap-2 mb-2 flex-wrap">
                <button 
                  onClick={() => setIconType('class')}
                  className={`text-xs font-bold px-3 py-2 sm:py-1 rounded-lg transition-all ${iconType === 'class' ? 'bg-primary text-white shadow-md' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}
                >
                  Icon Class
                </button>
                <button 
                  onClick={() => setIconType('url')}
                  className={`text-xs font-bold px-3 py-2 sm:py-1 rounded-lg transition-all ${iconType === 'url' ? 'bg-primary text-white shadow-md' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}
                >
                  Image/GIF/MP4 URL
                </button>
              </div>
              {iconType === 'class' ? (
                <input 
                  type="text" 
                  className="input-field text-sm" 
                  value={icon} 
                  onChange={e => setIcon(e.target.value)} 
                  placeholder="e.g., fingerprint, file-text, shield" 
                />
              ) : (
                <div className="space-y-3">
                  <input 
                    type="text" 
                    className="input-field text-sm" 
                    value={icon} 
                    onChange={e => setIcon(e.target.value)} 
                    placeholder="e.g., https://example.com/icon.png or https://example.com/animation.gif" 
                  />
                  <p className="text-[11px] text-slate-500">Recommended poster size: 1050 × 600 px (7:4 ratio)</p>
                  {icon && !mediaErrors['service-icon'] && (
                    <div className="w-full aspect-[7/4] bg-slate-100 rounded-xl flex items-center justify-center border border-slate-200 overflow-hidden">
                      {icon.toLowerCase().endsWith('.mp4') ? (
                        <video 
                          src={icon} 
                          className="w-full h-full object-contain" 
                          muted 
                          autoPlay 
                          loop 
                          playsInline
                          onError={() => handleMediaError('service-icon')}
                          onLoadStart={() => handleMediaLoad('service-icon')}
                        />
                      ) : (
                        <img 
                          src={icon} 
                          alt="Preview" 
                          className="w-full h-full object-contain" 
                          onError={() => handleMediaError('service-icon')}
                          onLoad={() => handleMediaLoad('service-icon')}
                        />
                      )}
                    </div>
                  )}
                  {mediaErrors['service-icon'] && (
                    <div className="bg-red-50 border-2 border-red-200 rounded-xl p-3 text-center">
                      <p className="text-sm text-red-600">⚠️ Failed to load image. Check the URL.</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block font-bold text-navy text-sm sm:text-base">Description</label>
            <textarea className="input-field text-sm min-h-20 sm:min-h-24" value={description} onChange={e => setDescription(e.target.value)} placeholder="Brief description of the service" />
          </div>

          {/* Sub-Services */}
          <div className="space-y-4">
            <div className="flex justify-between items-center gap-2 flex-wrap">
              <h4 className="font-bold text-navy text-sm sm:text-base">Sub-Services & Charges ({subservices.length})</h4>
              <button onClick={handleAddSubService} className="btn-outline py-2 px-3 sm:px-4 text-xs sm:text-sm flex items-center gap-2 inline-flex"><IconRenderer name="plus" className="w-4 h-4" /> <span className="hidden sm:inline">Add</span> Sub-Service</button>
            </div>
            <div className="space-y-4 max-h-96 overflow-y-auto border border-slate-200 rounded-xl p-3 sm:p-4 bg-slate-50">
              {subservices.length === 0 ? (
                <div className="text-center py-8 text-slate-400">
                  <p className="text-sm">No sub-services added yet</p>
                </div>
              ) : (
                subservices.map((ss, i) => (
                  <div key={i} className="bg-white rounded-lg sm:rounded-xl border-2 border-slate-200 hover:border-primary/40 transition-all">
                    {/* Sub-service header - clickable to expand/collapse */}
                    <div 
                      onClick={() => toggleSubServiceExpanded(i)}
                      className="p-3 sm:p-4 cursor-pointer flex items-center justify-between gap-2 hover:bg-slate-50 transition-all"
                    >
                      <div className="flex-1 min-w-0">
                        <h5 className="font-bold text-navy text-sm sm:text-base truncate">{ss.name || `Sub-Service ${i + 1}`}</h5>
                        <p className="text-xs text-slate-500">₹{ss.charge}</p>
                      </div>
                      <button 
                        className="text-slate-400 hover:text-navy transition-colors flex-shrink-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSubServiceExpanded(i);
                        }}
                      >
                        {expandedSubServices[i] ? '▼' : '▶'}
                      </button>
                    </div>

                    {/* Expanded content */}
                    {expandedSubServices[i] && (
                      <div className="border-t border-slate-200 p-3 sm:p-4 space-y-4">
                        <div className="flex gap-2 sm:gap-3 items-center flex-col sm:flex-row">
                          <input type="text" className="input-field py-2 text-sm flex-1" placeholder="Sub-service name" value={ss.name} onChange={e => {
                            const newSS = [...subservices];
                            newSS[i].name = e.target.value;
                            setSubservices(newSS);
                          }} />
                          <input type="number" className="input-field py-2 text-sm w-full sm:w-32" placeholder="Charge" value={ss.charge} onChange={e => {
                            const newSS = [...subservices];
                            const charge = parseFloat(e.target.value);
                            newSS[i].charge = Number.isFinite(charge) ? charge : 0;
                            setSubservices(newSS);
                          }} />
                          <input type="number" className="input-field py-2 text-sm w-full sm:w-32" placeholder="Orig. Price" value={ss.originalCharge || ''} onChange={e => {
                            const newSS = [...subservices];
                            const originalCharge = parseFloat(e.target.value);
                            newSS[i].originalCharge = Number.isFinite(originalCharge) ? originalCharge : undefined;
                            setSubservices(newSS);
                          }} />
                          <button onClick={() => setSubservices(subservices.filter((_, idx) => idx !== i))} className="text-red-500 hover:text-red-700 hover:scale-110 transition-all p-2 rounded-lg hover:bg-red-50 w-full sm:w-auto">
                            <IconRenderer name="trash" className="w-5 h-5 mx-auto sm:mx-0" />
                          </button>
                        </div>

                        {/* Sub-service image/background */}
                        <div className="space-y-3 bg-slate-50 rounded-lg sm:rounded-xl p-3 sm:p-4 border-2 border-slate-100">
                          <div className="flex justify-between items-center gap-2 flex-wrap">
                            <h5 className="text-xs font-bold text-navy/70 uppercase tracking-wider">Display Image</h5>
                            <div className="flex gap-2">
                              <button 
                                onClick={() => {
                                  const newSS = [...subservices];
                                  newSS[i].imageType = newSS[i].imageType === 'url' ? 'class' : 'url';
                                  setSubservices(newSS);
                                }}
                                className={`text-xs font-bold px-2 py-1.5 rounded-lg transition-all ${ss.imageType === 'url' ? 'bg-primary text-white shadow-md' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}
                              >
                                {ss.imageType === 'url' ? '🖼️ Image/Video' : '🎨 Icon Class'}
                              </button>
                            </div>
                          </div>
                          
                          {ss.imageType === 'url' ? (
                            <div className="space-y-2">
                              <input 
                                type="text" 
                                className="input-field text-xs sm:text-sm" 
                                value={ss.image || ''} 
                                onChange={e => {
                                  const newSS = [...subservices];
                                  newSS[i].image = e.target.value;
                                  setSubservices(newSS);
                                }}
                                placeholder="https://example.com/image.jpg" 
                              />
                              <p className="text-[11px] text-slate-500">Recommended poster size: 1050 × 600 px (7:4 ratio)</p>
                              {ss.image && !mediaErrors[`sub-${i}`] && (
                                <div className="w-full aspect-[7/4] bg-slate-100 rounded-xl flex items-center justify-center border border-slate-200 overflow-hidden">
                                  {ss.image.toLowerCase().endsWith('.mp4') ? (
                                    <video 
                                      src={ss.image} 
                                      className="w-full h-full object-contain" 
                                      muted 
                                      autoPlay 
                                      loop 
                                      playsInline
                                      onError={() => handleMediaError(`sub-${i}`)}
                                      onLoadStart={() => handleMediaLoad(`sub-${i}`)}
                                    />
                                  ) : (
                                    <img 
                                      src={ss.image} 
                                      alt="Preview" 
                                      className="w-full h-full object-contain" 
                                      onError={() => handleMediaError(`sub-${i}`)}
                                      onLoad={() => handleMediaLoad(`sub-${i}`)}
                                    />
                                  )}
                                </div>
                              )}
                              {mediaErrors[`sub-${i}`] && (
                                <div className="bg-red-50 border-2 border-red-200 rounded-lg p-2 text-center">
                                  <p className="text-xs text-red-600">⚠️ Failed to load image</p>
                                </div>
                              )}
                            </div>
                          ) : (
                            <input 
                              type="text" 
                              className="input-field text-xs sm:text-sm" 
                              value={ss.image || ''} 
                              onChange={e => {
                                const newSS = [...subservices];
                                newSS[i].image = e.target.value;
                                setSubservices(newSS);
                              }}
                              placeholder="e.g., file-text, shield" 
                            />
                          )}
                        </div>
                        
                        {/* Sub-service specific fields */}
                        <div className="pl-3 sm:pl-6 border-l-4 border-primary/30 space-y-3 bg-primary/5 p-3 sm:p-4 rounded-lg sm:rounded-xl">
                          <div className="flex justify-between items-center gap-2 flex-wrap">
                            <h5 className="text-xs font-bold text-navy/70 uppercase tracking-wider">Fields</h5>
                            <div className="flex gap-2">
                              <button 
                                onClick={() => handleToggleJsonModeSub(i)}
                                className={`text-xs font-bold px-2.5 py-1.5 rounded-lg transition-all ${jsonModeSubs[i] ? 'bg-blue-600 text-white shadow-md' : 'bg-slate-300 text-slate-700 hover:bg-slate-400'}`}
                              >
                                {jsonModeSubs[i] ? '📝 JSON' : '📝 JSON'}
                              </button>
                              {!jsonModeSubs[i] && (
                                <button 
                                  onClick={() => {
                                    const newSS = [...subservices];
                                    if (!newSS[i].fields) newSS[i].fields = [];
                                    newSS[i].fields!.push({ label: '', type: 'text' });
                                    setSubservices(newSS);
                                  }}
                                  className="text-xs font-bold text-primary hover:underline flex items-center gap-1 px-2.5 py-1.5 rounded-lg hover:bg-white/60"
                                >
                                  <IconRenderer name="plus" className="w-3 h-3" /> Field
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Payment Methods */}
                          <div className="space-y-2">
                            <label className="text-xs font-bold text-navy/50 uppercase">Payment Methods</label>
                            <div className="flex flex-wrap gap-2">
                              {[
                                { value: 'razorpay', label: 'Razorpay (Online)' },
                                { value: 'pay_after_work', label: 'Pay After Work' },
                                { value: 'cash', label: 'Cash' },
                                { value: 'free', label: 'Free' },
                              ].map(({ value: m, label }) => {
                                const currentMethods = Array.isArray(ss.paymentMethods) ? ss.paymentMethods : [];
                                return (
                                  <label key={m} className="flex items-center gap-2 text-xs bg-white px-2.5 py-1.5 rounded-lg border-2 border-slate-200 hover:border-primary cursor-pointer transition-all hover:shadow-sm">
                                    <input
                                      type="checkbox"
                                      checked={currentMethods.includes(m)}
                                      onChange={e => {
                                        const newSS = [...subservices];
                                        const existing = Array.isArray(newSS[i].paymentMethods) ? newSS[i].paymentMethods : [];
                                        if (e.target.checked) {
                                          newSS[i].paymentMethods = Array.from(new Set([...existing, m]));
                                        } else {
                                          newSS[i].paymentMethods = existing.filter(pm => pm !== m);
                                        }
                                        setSubservices(newSS);
                                      }}
                                    />
                                    <span className="text-xs font-medium text-navy">{label}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>

                          {/* Fields rendering */}
                          {jsonModeSubs[i] ? (
                            <div className="space-y-2 bg-slate-900 p-2 sm:p-3 rounded-lg border-2 border-slate-700">
                              <textarea 
                                className="w-full h-32 sm:h-40 bg-slate-800 text-white font-mono text-xs p-2 rounded border border-slate-600 focus:border-primary focus:outline-none" 
                                value={subFieldsJson[i] || '[]'}
                                onChange={e => setSubFieldsJson({ ...subFieldsJson, [i]: e.target.value })}
                              />
                            </div>
                          ) : (
                            ss.fields && ss.fields.length > 0 ? (
                              <div className="space-y-3">
                                {ss.fields.map((f, fi) => (
                                  <div key={fi} className="space-y-2 bg-white rounded-lg sm:rounded-xl p-3 sm:p-4 border-2 border-slate-100 hover:border-primary/30 transition-all">
                                    <div className="flex gap-2 items-center flex-col sm:flex-row">
                                      <input type="text" className="input-field py-1 text-xs sm:text-sm flex-1" placeholder="Field Label" value={f.label} onChange={e => {
                                        const newSS = [...subservices];
                                        newSS[i].fields![fi].label = e.target.value;
                                        setSubservices(newSS);
                                      }} />
                                      <SelectDropdown className="input-field py-1 text-xs sm:text-sm w-full sm:w-48" value={f.type} onChange={value => {
                                        const newSS = [...subservices];
                                        newSS[i].fields![fi].type = value as any;
                                        setSubservices(newSS);
                                      }} options={[
                                        { value: 'text', label: 'Text' },
                                        { value: 'email', label: 'Email' },
                                        { value: 'phone', label: 'Phone' },
                                        { value: 'date', label: 'Date' },
                                        { value: 'file', label: 'File Upload' },
                                        { value: 'textarea', label: 'Textarea' },
                                        { value: 'select', label: 'Select Dropdown' },
                                        { value: 'multiselect', label: 'Multi-select' },
                                      ]} />
                                      <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                                        <input
                                          type="checkbox"
                                          checked={f.required !== false}
                                          onChange={e => {
                                            const newSS = [...subservices];
                                            newSS[i].fields![fi].required = e.target.checked;
                                            setSubservices(newSS);
                                          }}
                                        />
                                        Required
                                      </label>
                                      <button onClick={() => {
                                        const newSS = [...subservices];
                                        newSS[i].fields = newSS[i].fields!.filter((_, idx) => idx !== fi);
                                        setSubservices(newSS);
                                      }} className="text-red-400 hover:text-red-600"><IconRenderer name="x" className="w-4 h-4" /></button>
                                    </div>

                                    {/* Dropdown Options for Sub-Service Fields */}
                                    {(f.type === 'select' || f.type === 'multiselect') && (
                                      <div className="ml-3 sm:ml-4 pl-3 sm:pl-3 border-l-4 border-primary/30 space-y-2 bg-primary/5 p-2 sm:p-3 rounded-lg">
                                        <label className="block text-xs font-bold text-navy/70 uppercase tracking-wider">Options</label>
                                        <div className="space-y-1">
                                          {(f.options || []).map((opt, optIdx) => (
                                            <div key={optIdx} className="flex gap-2 items-center">
                                              <input 
                                                type="text" 
                                                className="input-field py-1 text-xs flex-1" 
                                                placeholder="Option value"
                                                value={opt}
                                                onChange={e => {
                                                  const newSS = [...subservices];
                                                  if (!newSS[i].fields![fi].options) newSS[i].fields![fi].options = [];
                                                  newSS[i].fields![fi].options![optIdx] = e.target.value;
                                                  setSubservices(newSS);
                                                }}
                                              />
                                              <button 
                                                type="button"
                                                onClick={() => {
                                                  const newSS = [...subservices];
                                                  newSS[i].fields![fi].options = newSS[i].fields![fi].options?.filter((_, idx) => idx !== optIdx) || [];
                                                  setSubservices(newSS);
                                                }}
                                                className="text-red-400 hover:text-red-600 p-1 rounded hover:bg-red-50 transition-all"
                                              >
                                                <IconRenderer name="x" className="w-4 h-4" />
                                              </button>
                                            </div>
                                          ))}
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const newSS = [...subservices];
                                            if (!newSS[i].fields![fi].options) newSS[i].fields![fi].options = [];
                                            newSS[i].fields![fi].options!.push('');
                                            setSubservices(newSS);
                                          }}
                                          className="text-xs font-bold text-primary hover:underline flex items-center gap-1 mt-2 px-2 py-1 rounded hover:bg-white/60"
                                        >
                                          <IconRenderer name="plus" className="w-3 h-3" /> Add Option
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className="text-xs text-slate-400 italic">No fields. Will use main service fields.</p>
                            )
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Main Fields */}
          <div className="space-y-4">
            <div className="flex justify-between items-center gap-2 sm:gap-4 flex-wrap">
              <h4 className="font-bold text-navy text-sm sm:text-base">Main Form Fields (Default)</h4>
              <div className="flex gap-2 flex-wrap">
                <button 
                  onClick={handleToggleJsonModeMain}
                  className={`text-xs font-bold px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg transition-all ${jsonModeMain ? 'bg-blue-600 text-white shadow-md' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}
                >
                  {jsonModeMain ? '📝 JSON (ON)' : '📝 JSON'}
                </button>
                {!jsonModeMain && (
                  <button onClick={handleAddField} className="btn-outline py-1.5 sm:py-2 px-2.5 sm:px-4 text-xs sm:text-sm flex items-center gap-2"><IconRenderer name="plus" className="w-4 h-4" /> <span className="hidden sm:inline">Add</span> Field</button>
                )}
              </div>
            </div>

            {jsonModeMain ? (
              <div className="space-y-2 bg-slate-900 p-3 sm:p-4 rounded-lg sm:rounded-xl border-2 border-slate-700">
                <label className="block text-xs font-bold text-white uppercase tracking-wider">JSON Format</label>
                <textarea 
                  className="w-full h-40 sm:h-64 bg-slate-800 text-white font-mono text-xs p-2 sm:p-3 rounded border border-slate-600 focus:border-primary focus:outline-none" 
                  value={mainFieldsJson}
                  onChange={e => setMainFieldsJson(e.target.value)}
                  placeholder={`Example:\n[\n  {\n    "label": "Full Name",\n    "type": "text"\n  }\n]`}
                />
                <p className="text-xs text-slate-400 italic">Edit & toggle mode to apply</p>
              </div>
            ) : (
              <div className="space-y-3">
                {fields.map((f, i) => (
                  <div key={i} className="space-y-2 bg-slate-50 p-4 sm:p-5 rounded-xl sm:rounded-2xl border-2 border-slate-100 hover:border-primary/30 transition-all">
                    <div className="flex gap-2 sm:gap-3 items-center flex-col sm:flex-row">
                      <input type="text" className="input-field py-2 text-sm flex-1" placeholder="Field Label" value={f.label} onChange={e => {
                        const newFields = [...fields];
                        newFields[i].label = e.target.value;
                        setFields(newFields);
                      }} />
                      <SelectDropdown className="input-field py-2 text-sm w-full sm:w-48" value={f.type} onChange={value => {
                        const newFields = [...fields];
                        newFields[i].type = value as any;
                        setFields(newFields);
                      }} options={[
                        { value: 'text', label: 'Text' },
                        { value: 'email', label: 'Email' },
                        { value: 'phone', label: 'Phone' },
                        { value: 'date', label: 'Date' },
                        { value: 'file', label: 'File Upload' },
                        { value: 'textarea', label: 'Textarea' },
                        { value: 'select', label: 'Select Dropdown' },
                        { value: 'multiselect', label: 'Multi-select' },
                      ]} />
                      <label className="flex items-center gap-1 text-xs whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={f.required !== false}
                          onChange={e => {
                            const newFields = [...fields];
                            newFields[i].required = e.target.checked;
                            setFields(newFields);
                          }}
                        />
                        Required
                      </label>
                      <button onClick={() => setFields(fields.filter((_, idx) => idx !== i))} className="text-red-500 hover:text-red-700 hover:scale-110 transition-all p-2 rounded-lg hover:bg-red-50 w-full sm:w-auto">
                        <IconRenderer name="trash" className="w-5 h-5 mx-auto sm:mx-0" />
                      </button>
                    </div>

                    {/* Dropdown Options Editor - Show when field type is 'select' */}
                    {(f.type === 'select' || f.type === 'multiselect') && (
                      <div className="ml-3 sm:ml-4 pl-3 border-l-4 border-primary/30 space-y-2 bg-primary/5 p-2 sm:p-3 rounded-lg">
                        <label className="block text-xs font-bold text-navy/70 uppercase tracking-wider">Dropdown Options</label>
                        <div className="space-y-2">
                          {(f.options || []).map((opt, optIdx) => (
                            <div key={optIdx} className="flex gap-2 items-center">
                              <input 
                                type="text" 
                                className="input-field py-1 text-xs sm:text-sm flex-1" 
                                placeholder="Option value"
                                value={opt}
                                onChange={e => {
                                  const newFields = [...fields];
                                  if (!newFields[i].options) newFields[i].options = [];
                                  newFields[i].options![optIdx] = e.target.value;
                                  setFields(newFields);
                                }}
                              />
                              <button 
                                type="button"
                                onClick={() => {
                                  const newFields = [...fields];
                                  newFields[i].options = newFields[i].options?.filter((_, idx) => idx !== optIdx) || [];
                                  setFields(newFields);
                                }}
                                className="text-red-400 hover:text-red-600 transition-colors p-1 rounded hover:bg-red-50"
                              >
                                <IconRenderer name="x" className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const newFields = [...fields];
                            if (!newFields[i].options) newFields[i].options = [];
                            newFields[i].options!.push('');
                            setFields(newFields);
                          }}
                          className="text-xs font-bold text-primary hover:underline flex items-center gap-1 mt-2 px-2 py-1 rounded hover:bg-white/60"
                        >
                          <IconRenderer name="plus" className="w-3 h-3" /> Add Option
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>

        <button onClick={handleSave} disabled={saving} className="btn-primary w-full py-3 sm:py-4 text-base sm:text-lg font-bold flex-shrink-0 rounded-b-2xl sm:rounded-b-3xl disabled:opacity-50">{saving ? 'Saving...' : 'Save Service'}</button>
      </motion.div>
    </div>
  );
}
