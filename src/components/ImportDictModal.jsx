import React, { useRef, useEffect } from 'react';
import { X, FileText, FileJson, Upload } from 'lucide-react';
import { useI18n } from '../i18n';

export default function ImportDictModal({ isOpen, onClose, onImport }) {
  const { t } = useI18n();
  const fileInputRef = useRef(null);

  // ESC 键关闭弹窗
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      onImport(file);
    }
    // 清空 input，以便重复选择同一个文件
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  return (
    <div className="fixed top-8 inset-x-0 bottom-0 bg-backdrop z-[110] flex items-center justify-center backdrop-blur-sm select-none">
      <div className="bg-surface-card border border-line-strong rounded-lg shadow-2xl w-[400px] max-w-[90vw] overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="h-10 flex items-center justify-between px-4 bg-surface-subtle border-b border-line-default">
          <span className="font-bold text-[13px] text-ink-base">{t('dict.import.title')}</span>
          <button onClick={onClose} className="text-ink-muted hover:text-ink-primary transition-colors">
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-[13px] text-ink-secondary">
          <p>
            {t('dict.import.desc').split('.txt').map((part, i) => 
              i === 0 ? part : 
              i === 1 ? <><span className="font-bold text-ink-primary">.txt</span>{part.split('.json')[0]}<span className="font-bold text-ink-primary">.json</span>{part.split('.json')[1]}</> : part
            )}
          </p>

          <div className="grid grid-cols-2 gap-4">
            {/* TXT Example */}
            <div className="border border-line-default rounded-lg p-3 bg-surface-input">
              <div className="flex items-center gap-2 mb-2 text-ink-base font-medium">
                <FileText size={16} className="text-blue-500" />
                {t('dict.import.format.txt')}
              </div>
              <pre className="text-[11px] font-mono text-ink-muted mb-1">
中=0001<br/>国=0002
              </pre>
            </div>

            {/* JSON Example */}
            <div className="border border-line-default rounded-lg p-3 bg-surface-input">
              <div className="flex items-center gap-2 mb-2 text-ink-base font-medium">
                <FileJson size={16} className="text-emerald-500" />
                {t('dict.import.format.json')}
              </div>
              <pre className="text-[11px] font-mono text-ink-muted mb-1 leading-tight">
{`{
  "charToCode": {
    "中": "0001"
  }
}`}
              </pre>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-surface-subtle border-t border-line-default flex justify-end gap-3">
          <input 
            type="file" 
            accept=".txt,.json" 
            className="hidden" 
            ref={fileInputRef}
            onChange={handleFileChange} 
          />
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-md border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[13px] font-medium"
          >
            {t('settings.cancel')}
          </button>
          <button
            onClick={handleUploadClick}
            className="px-4 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white transition-colors text-[13px] font-medium flex items-center gap-1.5"
          >
            <Upload size={14} /> {t('dict.import.btn')}
          </button>
        </div>
      </div>
    </div>
  );
}
