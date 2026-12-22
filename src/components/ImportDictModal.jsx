import React, { useRef } from 'react';
import { FileText, FileJson, Upload } from 'lucide-react';
import { useI18n } from '../i18n';
import Modal from './common/Modal';

export default function ImportDictModal({ isOpen, onClose, onImport }) {
  const { t } = useI18n();
  const fileInputRef = useRef(null);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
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

  const footer = (
    <>
      <input
        type="file"
        accept=".txt,.json"
        className="hidden"
        ref={fileInputRef}
        onChange={handleFileChange}
      />
      <button
        type="button"
        onClick={onClose}
        className="px-4 py-1.5 rounded-md border border-line-strong text-ink-base hover:bg-surface-hover transition-colors text-[13px] font-medium cursor-pointer"
      >
        {t('settings.cancel')}
      </button>
      <button
        type="button"
        onClick={handleUploadClick}
        className="px-4 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white transition-colors text-[13px] font-medium flex items-center gap-1.5 cursor-pointer"
      >
        <Upload size={14} /> {t('dict.import.btn')}
      </button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('dict.import.title')}
      footer={footer}
      zIndex="z-[110]"
      widthClass="w-[400px] max-w-[90vw]"
      className="animate-in fade-in zoom-in-95 duration-200"
      bodyClassName="p-6 space-y-5 text-[13px] text-ink-secondary"
    >
      <p>
        {t('dict.import.desc').split('.txt').map((part, i) => {
          if (i !== 1) return <React.Fragment key={i}>{part}</React.Fragment>;
          const [beforeJson, afterJson] = part.split('.json');
          return (
            <React.Fragment key={i}>
              <span className="font-bold text-ink-primary">.txt</span>
              {beforeJson}
              {afterJson !== undefined && (
                <>
                  <span className="font-bold text-ink-primary">.json</span>
                  {afterJson}
                </>
              )}
            </React.Fragment>
          );
        })}
      </p>

      <div className="grid grid-cols-2 gap-4">
        {/* TXT 示例 */}
        <div className="border border-line-default rounded-lg p-3 bg-surface-input">
          <div className="flex items-center gap-2 mb-2 text-ink-base font-medium">
            <FileText size={16} className="text-blue-500" />
            {t('dict.import.format.txt')}
          </div>
          <pre className="text-[11px] font-mono text-ink-muted mb-1">
中=0001<br />国=0002
          </pre>
        </div>

        {/* JSON 示例 */}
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
    </Modal>
  );
}
