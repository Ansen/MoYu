import { testFontOptions } from './fonts.test.js';
import { testThemeConfig } from './theme.test.js';
import { testI18nReader } from './i18n_reader.test.js';
import { testMarkersConfig } from './markers.test.js';
import { testHighlighterLogic } from './highlighter_logic.test.js';
import { testReaderToolbarLogic } from './reader_toolbar.test.js';
import { testAudioPlayerLogic } from './audio_player.test.js';
import { testEpubExportFormatting } from './epub_export.test.js';
import { testPdfExport } from './pdf_export.test.js';
import { testDatasetExportConsistency } from './dataset_export.test.js';
import { testStructuredRandom } from './structured_random.test.js';
import { testRadioInterferenceLogic } from './radio_interference.test.js';
import { testFollowTrainingLogic } from './follow_training.test.js';
import { testTrainingHistoryAndExport } from './training_history_and_export.test.js';
import { testWindowStateSettings } from './window_state_settings.test.js';
import { testReadingProgressRecovery } from './reading_progress.test.js';
import { testTocScrollPositioning } from './toc_scroll.test.js';
import { testBatchMp3NamingAndPlan } from './batch_mp3.test.js';
import { testBatchMp3Concurrency } from './batch_mp3_concurrency.test.js';

console.log('========================================');
console.log('    MoYu Reader Unit Test Suite        ');
console.log('========================================\n');

async function main() {
  try {
    testFontOptions();
    testThemeConfig();
    testI18nReader();
    testMarkersConfig();
    testHighlighterLogic();
    testReaderToolbarLogic();
    testStructuredRandom();
    await testAudioPlayerLogic();
    testRadioInterferenceLogic();
    testFollowTrainingLogic();
    testTrainingHistoryAndExport();
    await testWindowStateSettings();
    await testReadingProgressRecovery();
    testTocScrollPositioning();
    testBatchMp3NamingAndPlan();
    await testBatchMp3Concurrency();
    testEpubExportFormatting();
    testPdfExport();
    testDatasetExportConsistency();

    console.log('========================================');
    console.log('🎉 ALL UNIT TESTS PASSED SUCCESSFULLY! ');
    console.log('========================================');
  } catch (error) {
    console.error('\n❌ UNIT TEST FAILED:');
    console.error(error);
    process.exit(1);
  }
}

main();
