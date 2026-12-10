import React, { useState, Suspense, lazy } from 'react';
import { FileText, Folder, Clock, PlusCircle, FileAudio } from 'lucide-react';
import { useI18n } from '../i18n';
import RecentFileItem from '../components/common/RecentFileItem';
import GeneratorDropdown from '../components/common/GeneratorDropdown';

const Reader = lazy(() => import('../components/Reader'));
const GeneratorModal = lazy(() => import('../components/GeneratorModal'));
const BatchMp3Modal = lazy(() => import('../components/BatchMp3Modal'));

export default function LibraryView({ ebook }) {
  const { 
    bookData, loading, openBookDialog, openFolderDialog, 
    closeBook, recentFiles, openFileProgrammatically, jumpToSibling, jumpToChapter,
    clearRecentFiles, removeRecentFile, loadGeneratedContent
  } = ebook;
  const { t } = useI18n();
  const [isGeneratorModalOpen, setIsGeneratorModalOpen] = useState(false);
  const [isBatchMp3ModalOpen, setIsBatchMp3ModalOpen] = useState(false);

  return (
    <div className="h-full flex flex-col bg-white dark:bg-[#1e1e1e]">
      
      {/* 书库列表区 / 最近打开 */}
      <div className="flex-1 overflow-y-auto p-8 custom-scrollbar">
        {recentFiles.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-slate-400 dark:text-[#555555] select-none space-y-6">
            <FileText size={48} className="opacity-30" strokeWidth={1} />
            <div className="text-center">
              <p className="text-[15px] font-semibold text-slate-600 dark:text-[#cccccc] mb-2">{t('library.empty.title')}</p>
              <p className="text-[13px] text-slate-400 dark:text-[#777777]">{t('library.empty.desc')}</p>
            </div>
            
            <div className="flex flex-wrap items-center justify-center gap-3.5 mt-8">
              <button 
                onClick={openBookDialog}
                disabled={loading}
                className="flex items-center gap-2 px-5 py-2.5 rounded-lg border border-indigo-100 dark:border-indigo-500/20 bg-indigo-50/50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-all font-medium text-[13px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PlusCircle size={18} />
                {loading ? t('library.opening') : t('library.import.file')}
              </button>
              <button 
                onClick={openFolderDialog}
                disabled={loading}
                className="flex items-center gap-2 px-5 py-2.5 rounded-lg border border-indigo-100 dark:border-indigo-500/20 bg-indigo-50/50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-all font-medium text-[13px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Folder size={18} />
                {t('library.import.folder')}
              </button>
              <GeneratorDropdown 
                onSelectMode={loadGeneratedContent}
                onOpenCustomModal={() => setIsGeneratorModalOpen(true)}
                disabled={loading}
                variant="large"
              />
              <button
                type="button"
                onClick={() => setIsBatchMp3ModalOpen(true)}
                disabled={loading}
                className="flex items-center gap-2 px-5 py-2.5 rounded-lg border border-sky-100 dark:border-sky-500/20 bg-sky-50/50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-100 dark:hover:bg-sky-500/20 transition-all font-medium text-[13px] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <FileAudio size={18} />
                {t('library.batchMp3.button', '批量转 MP3')}
              </button>
            </div>
          </div>
        ) : (
          <div className="w-full select-none space-y-8">
            
            {/* Primary Action Buttons: Unified Clean Indigo Buttons */}
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 dark:border-[#333333] pb-6">
              <button 
                onClick={openBookDialog}
                disabled={loading}
                className="flex items-center gap-2 px-4 py-2 rounded-lg border border-indigo-100 dark:border-indigo-500/20 bg-indigo-50/50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-all font-medium text-[13px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <PlusCircle size={16} />
                {loading ? t('library.opening') : t('library.import.file')}
              </button>
              <button 
                onClick={openFolderDialog}
                disabled={loading}
                className="flex items-center gap-2 px-4 py-2 rounded-lg border border-indigo-100 dark:border-indigo-500/20 bg-indigo-50/50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition-all font-medium text-[13px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Folder size={16} />
                {t('library.import.folder')}
              </button>
              <GeneratorDropdown 
                onSelectMode={loadGeneratedContent}
                onOpenCustomModal={() => setIsGeneratorModalOpen(true)}
                disabled={loading}
              />
              <button
                type="button"
                onClick={() => setIsBatchMp3ModalOpen(true)}
                disabled={loading}
                className="flex items-center gap-2 px-4 py-2 rounded-lg border border-sky-100 dark:border-sky-500/20 bg-sky-50/50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-100 dark:hover:bg-sky-500/20 transition-all font-medium text-[13px] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <FileAudio size={16} />
                {t('library.batchMp3.button', '批量转 MP3')}
              </button>
            </div>

            {/* Recent Files List */}
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2 text-slate-500 dark:text-[#888888]">
                  <Clock size={16} />
                  <h2 className="text-[13px] font-bold uppercase tracking-wider">{t('library.recent')}</h2>
                </div>
                {recentFiles.length > 0 && (
                  <button 
                    onClick={clearRecentFiles}
                    className="text-[12px] text-slate-400 hover:text-red-500 transition-colors px-2 py-1 whitespace-nowrap cursor-pointer"
                  >
                    {t('library.clear.all')}
                  </button>
                )}
              </div>
              <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))' }}>
                {recentFiles.map((item, idx) => (
                  <RecentFileItem
                    key={idx}
                    item={item}
                    onClick={() => openFileProgrammatically(item.path, item.name, item.type === 'folder')}
                    onRemove={removeRecentFile}
                    styleVariant="library"
                  />
                ))}
              </div>
            </div>
            
          </div>
        )}
      </div>

      {bookData && (
        <Suspense fallback={null}>
          <Reader 
            bookData={bookData} 
            onClose={closeBook} 
            jumpToSibling={jumpToSibling}
            jumpToChapter={jumpToChapter}
            onRegenerate={bookData.isGenerated ? () => loadGeneratedContent(bookData.generatorConfig || bookData.generatorMode) : undefined}
            loadGeneratedContent={loadGeneratedContent}
          />
        </Suspense>
      )}

      {/* Custom Generator Configuration Modal */}
      {isGeneratorModalOpen && (
        <Suspense fallback={null}>
          <GeneratorModal
            isOpen={isGeneratorModalOpen}
            onClose={() => setIsGeneratorModalOpen(false)}
            onGenerate={loadGeneratedContent}
          />
        </Suspense>
      )}

      {/* Batch File/Folder to MP3 Modal */}
      {isBatchMp3ModalOpen && (
        <Suspense fallback={null}>
          <BatchMp3Modal
            isOpen={isBatchMp3ModalOpen}
            onClose={() => setIsBatchMp3ModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
