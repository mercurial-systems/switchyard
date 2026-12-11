import "./styles.css";

export { verityMarkUrl } from "./assets";
export {
    ChangedFileDiff,
    type ChangedFileDiffComment,
    type ChangedFileDiffCommentDraft,
    type ChangedFileDiffCommentSide,
    type ChangedFileDiffProps,
} from "./ChangedFileDiff";
export {
    ReviewComment,
    reviewCommentPlace,
    type ReviewCommentProps,
    type ReviewCommentSide,
} from "./ReviewComment";
export {
    ReviewStream,
    type ReviewStreamComment,
    type ReviewStreamCommentDraft,
    type ReviewStreamFile,
    type ReviewStreamProps,
    type ReviewStreamSingleFile,
} from "./ReviewStream";
export { CompactActivityRow, type CompactActivityRowProps } from "./CompactActivityRow";
export { compactCount } from "./countText";
export { CodeBlock, codeBlockLanguage, type CodeBlockProps } from "./CodeBlock";
export { CodeEditor, type CodeEditorProps, type CodeEditorReveal } from "./CodeEditor";
export {
    ScrollArea,
    ScrollbarTrack,
    ScrollbarTracks,
    scrollbarControllerCreate,
    type ScrollAreaProps,
    type ScrollbarAxes,
    type ScrollbarAxis,
    type ScrollbarController,
    type ScrollbarPlacement,
} from "./Scrollbar";
export { CodeHighlightWorkers } from "./CodeHighlightWorkers";
export { SplashScreen, type SplashScreenProps } from "./SplashScreen";
export { SplashCover, type SplashCoverProps } from "./SplashCover";
export { SplitColumn, type SplitColumnProps } from "./SplitColumn";
export {
    AGENT_WORKING_STATUS_ROW_HEIGHT,
    AgentWorkingStatus,
    type AgentWaitStatus,
    type AgentWorkingPhase,
    type AgentWorkingStatusProps,
} from "./AgentWorkingStatus";
export { TurnSummary, type TurnSummaryProps } from "./TurnSummary";
export { Tooltip, type TooltipPlacement, type TooltipProps } from "./Tooltip";
export { CopyButton, type CopyButtonProps } from "./CopyButton";
export { ScrollingText, type ScrollingTextProps } from "./ScrollingText";
export { TypedText, type TypedTextProps } from "./TypedText";
export {
    ConversationComputeEvent,
    type ConversationComputeEventProps,
} from "./ConversationComputeEvent";
export { ConversationErrorCard, type ConversationErrorCardProps } from "./ConversationErrorCard";
export { AgentDesk, type AgentDeskProps, type DeskListItem, type DeskRun } from "./AgentDesk";
export {
    AgentTracePanel,
    type AgentTracePanelEntry,
    type AgentTracePanelProps,
    type AgentTracePanelStatus,
} from "./AgentTracePanel";
export {
    AgentTraceRow,
    type AgentTraceRowKind,
    type AgentTraceRowProps,
    type AgentTraceRowStatus,
} from "./AgentTraceRow";
export {
    AgentRunCard,
    type AgentRun,
    type AgentRunAction,
    type AgentRunCardProps,
    type AgentRunStatus,
    type AgentRunStep,
} from "./AgentRunCard";
export {
    ApprovalCard,
    type ApprovalCardProps,
    type ApprovalRequest,
    type ApprovalResolution,
} from "./ApprovalCard";
export {
    AppShell,
    APP_SHELL_PANEL_DEFAULT_WIDTH,
    type AppShellFocusedPane,
    type AppShellProps,
} from "./AppShell";
export {
    Avatar,
    type AvatarProps,
    type AvatarSize,
    type AvatarType,
    type ToneName,
} from "./Avatar";
export { StemCell, type StemCellMark, type StemCellProps } from "./StemCell";
export { AutomatedTag, type AutomatedTagProps } from "./AutomatedTag";
export {
    Badge,
    type BadgeProps,
    type BadgeVariant,
    CountBadge,
    type CountBadgeProps,
    KeyCap,
    type KeyCapProps,
    ReactionChip,
    type ReactionChipProps,
} from "./Badge";
export { Box, type BoxProps } from "./Box";
export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from "./Button";
export { ChannelHeader, type ChannelHeaderProps, type ChannelMember } from "./ChannelHeader";
export { PanelHeader, type PanelHeaderProps } from "./PanelHeader";
export { AudienceToggle, type AudienceToggleProps, type AudienceValue } from "./AudienceToggle";
export {
    Composer,
    type ComposerProps,
    ContextChips,
    type ContextChipsProps,
    type ContextItem,
    type ContextKind,
    type Mentionable,
    MentionPicker,
    type MentionPickerProps,
} from "./Composer";
export {
    type ComposerAttachmentPreview,
    type ComposerAttachmentPreviewKind,
    ComposerAttachmentPreviews,
    type ComposerAttachmentPreviewsProps,
} from "./ComposerAttachmentPreviews";
export {
    ComposerModelControl,
    type ComposerModelAccount,
    type ComposerModelAccountUsage,
    type ComposerModelChoice,
    type ComposerModelControlPreview,
    type ComposerModelControlProps,
    type ComposerModelEffort,
    type ComposerModelSelection,
    type ComposerModelService,
    type ComposerModelUsage,
    type ComposerModelUsageWatch,
    type ComposerModelUsageWindow,
} from "./ComposerModelControl";
export {
    verityHarnessComposerModelControlProps,
    verityHarnessComposerModelUsageProject,
    verityHarnessComposerModelUsageWatch,
} from "./verityHarnessComposerModelControl";
export type {
    ConversationSwitchSource,
    ConversationSwitchTarget,
} from "./conversationSwitchTargets";
export {
    DiffSnippet,
    type DiffLine,
    type DiffLineKind,
    type DiffSnippetProps,
} from "./DiffSnippet";
export { ToolCallPreview, type ToolCallPreviewProps } from "./ToolCallPreview";
export type { Dimension } from "./dimensions";
export { EventCard, type EventCardProps } from "./EventCard";
export { Fade, type FadeProps } from "./Fade";
export {
    FileTree,
    FileTreeFamilyIcon,
    fileTreeFamily,
    type FileTreeFamily,
    type FileTreeGitStatus,
    type FileTreeNode,
    type FileTreeProps,
    type FileTreeSelectModifiers,
} from "./FileTree";
export { FilePanel, type FilePanelProps } from "./FilePanel";
export {
    FileBrowser,
    type FileBrowserLayout,
    type FileBrowserProps,
    type FileBrowserScope,
} from "./FileBrowser";
export { FilePathLabel, type FilePathLabelProps } from "./FilePathLabel";
export {
    FilePreview,
    filePreviewKind,
    type FilePreviewContent,
    type FilePreviewKind,
    type FilePreviewProps,
} from "./FilePreview";
export {
    ImageViewer,
    type ImageViewerContent,
    type ImageViewerLoadedImage,
    type ImageViewerProps,
} from "./ImageViewer";
export { VideoViewer, type VideoViewerContent, type VideoViewerProps } from "./VideoViewer";
export { FileEditor, type FileEditorProps } from "./FileEditor";
export {
    commandShortcut,
    commandShortcutMatches,
    windowShortcutBlocked,
    type CommandShortcut,
    type KeyboardShortcut,
} from "./keyboardShortcut";
export { WindowShortcuts, type WindowShortcutAction } from "./WindowShortcuts";
export type { HtmlPreviewFailure, HtmlPreviewProps, HtmlPreviewRenderer } from "./htmlPreview";
export {
    INLINE_PAGE_CONTENT_GAP,
    INLINE_PAGE_MAX_HEIGHT,
    INLINE_PAGE_TITLE_HEIGHT,
    inlinePageHeight,
    type InlinePageFit,
    type InlinePageGeometry,
    type InlinePagePlacement,
    type InlinePageRender,
} from "./inlinePageFit";
export { InlinePage, type InlinePageProps } from "./InlinePage";
export type { ConversationInlinePages } from "./conversationInlinePages";
export type { MediaWindowOpener, MediaWindowRequest } from "./mediaWindow";
export { HtmlPreviewFrame, type HtmlPreviewFrameProps } from "./HtmlPreviewFrame";
export { HtmlPreviewError, type HtmlPreviewErrorProps } from "./HtmlPreviewError";
export {
    MarkdownDocument,
    markdownDocumentLinkPath,
    markdownDocumentLinkTarget,
    type MarkdownDocumentProps,
    type MarkdownDocumentReferences,
} from "./MarkdownDocument";
export {
    fileReferenceFragment,
    fileReferenceSplit,
    type FileLinkOpenHandler,
    type FileOpenHandler,
    type FileReference,
} from "./fileReference";
export { MathFormula, type MathFormulaProps } from "./MathFormula";
export { MermaidDiagram, type MermaidDiagramProps } from "./MermaidDiagram";
export { Icon, type IconName, iconNames, type IconProps } from "./Icon";
export {
    Ionicon,
    type IoniconName,
    type IoniconProps,
    ioniconNames,
    Octicon,
    type OcticonName,
    type OcticonProps,
    octiconNames,
} from "./vectorIcons/VectorIcon";
export {
    DayDivider,
    Message,
    MessageList,
    type MessageDeliveryState,
    type MessageImage,
    type MessageListProps,
    type MessageListLegacyScrollPosition,
    type MessageListScrollPosition,
    type MessageProps,
    type MessageReaction,
    type MessageSegment,
    SteeringNotice,
    SystemNotice,
    type SystemNoticeSegment,
} from "./Message";
export {
    type LinkOpenHandler,
    type LinkOpenPlacement,
    type MessageGenerationStatus,
} from "./MessageMarkdown";
export { type MessageReferences, type MessageReferenceView } from "./messageReferences";
export { Lightbox, type LightboxProps } from "./Lightbox";
export { Rail, type RailItem, type RailProps } from "./Rail";
export {
    ThemeScope,
    type ScrollbarVisibility,
    type ThemeMode,
    type ThemeScopeProps,
} from "./ThemeScope";
export { haptic, type HapticSignal } from "./haptics";
export {
    Sidebar,
    sidebarReorderMove,
    type SidebarHeaderAction,
    type SidebarItem,
    type SidebarItemAction,
    type SidebarNumberShortcutTarget,
    type SidebarProps,
    type SidebarReorder,
    type SidebarSearch,
    type SidebarSection,
} from "./Sidebar";
export {
    SidebarSectionContext,
    SidebarSectionTail,
    type SidebarSectionContextProps,
    type SidebarSectionTailProps,
} from "./SidebarSectionDetails";
export {
    WorkCoordinationSummary,
    type WorkCoordinationSummaryProps,
} from "./WorkCoordinationSummary";
export {
    SidebarFooter,
    type SidebarFooterConnection,
    type SidebarFooterProps,
} from "./SidebarFooter";
export {
    VerityHarnessConnectionStatus,
    type VerityHarnessConnectionStatusProps,
} from "./VerityHarnessConnectionStatus";
export {
    AgentActivityRow,
    type ActivityMotion,
    type ActivityTreatment,
    type AgentActivityRowProps,
} from "./AgentActivityRow";
export { ConversationEntryView, type ConversationEntryViewProps } from "./ConversationEntryView";
export { DelegatedAgentActivity, type DelegatedAgentActivityProps } from "./DelegatedAgentActivity";
export { ContextMenu, type ContextMenuProps } from "./ContextMenu";
export { LinkContextMenu, type LinkContextMenuProps } from "./LinkContextMenu";
export { ContextMeter, type ContextMeterProps } from "./ContextMeter";
export {
    fileTreeBuild,
    fileTreeExpanded,
    fileTreeFlatten,
    fileTreeRanked,
    fileTreeVisibleFiles,
    type FileTreeBuildEntry,
    type FileTreeExpansion,
} from "./fileTreeBuild";
export { filePathMatches } from "./fileTreeSearch";
export { fileEntriesSort, fileNameCompare, filePathCompare } from "./fileTreeSort";
export {
    ConversationStatus,
    ConversationView,
    type ConversationViewProps,
} from "./ConversationView";
export {
    ComposerFooterBar,
    ConversationDock,
    FloatingConversationDock,
    type ComposerFooterBarProps,
    type ConversationDockProps,
    type FloatingConversationDockProps,
} from "./ConversationDock";
export { ComposerPanel, type ComposerPanelProps } from "./ComposerPanel";
export {
    VerityHarnessUserInputPrompt,
    type VerityHarnessUserInputAnswerMap,
    type VerityHarnessUserInputPromptProps,
    type VerityHarnessUserInputPromptVariant,
} from "./VerityHarnessUserInputPrompt";
export {
    VerityHarnessControlMenu,
    type VerityHarnessControlMenuProps,
    VerityHarnessSessionControls,
    type VerityHarnessSessionControlsProps,
} from "./VerityHarnessSessionControls";
export {
    CommandPicker,
    commandPickerItems,
    type CommandPickerItem,
    type CommandPickerProps,
} from "./CommandPicker";
export { VerityHarnessUsagePanel, type VerityHarnessUsagePanelProps } from "./VerityHarnessUsagePanel";
export {
    VerityHarnessProjectSettingsDialog,
    type VerityHarnessProjectComputeChoice,
    type VerityHarnessProjectComputeMode,
    type VerityHarnessProjectComputeSection,
    type VerityHarnessProjectSettingsDialogProps,
    type VerityHarnessProjectSetupSection,
} from "./VerityHarnessProjectSettingsDialog";
export {
    VerityHarnessCreateTaskPage,
    type VerityHarnessCreateTaskPageProps,
} from "./VerityHarnessCreateTaskPage";
export {
    VerityHarnessProjectCloneDialog,
    type VerityHarnessProjectCloneDialogProps,
} from "./VerityHarnessProjectCloneDialog";
export {
    VerityHarnessTaskBrowseDialog,
    type VerityHarnessTaskBrowseDialogProps,
    type VerityHarnessTaskBrowseEntry,
} from "./VerityHarnessTaskBrowseDialog";
export {
    VerityHarnessActivityPanel,
    type VerityHarnessActivityPanelProps,
} from "./VerityHarnessActivityPanel";
export {
    VERITY_HARNESS_ACTIVITY_CONTROL_TRANSCRIPT_HEIGHT,
    VerityHarnessActivityControl,
    type VerityHarnessActivityControlProps,
} from "./VerityHarnessActivityControl";
export {
    SearchField,
    type SearchFieldEditableProps,
    type SearchFieldOpenerProps,
    type SearchFieldProps,
    TitleBar,
    type TitleBarEditableProps,
    type TitleBarOpenerProps,
    type TitleBarPlainProps,
    type TitleBarProps,
    WindowDragRegion,
    type WindowDragRegionProps,
} from "./TitleBar";
export {
    TextField,
    type TextFieldProps,
    type TextFieldSize,
    type TextFieldType,
} from "./TextField";
export { Select, type SelectOption, type SelectProps, type SelectSize } from "./Select";
export { LoadingSwap, type LoadingSwapProps } from "./LoadingSwap";
export {
    SPINNER_FRAMES,
    SPINNER_VARIANTS,
    Spinner,
    type SpinnerProps,
    type SpinnerTone,
    type SpinnerVariant,
} from "./Spinner";
export {
    ShimmerText,
    type ShimmerTextProps,
    type ShimmerTextSweep,
    type ShimmerTextTone,
} from "./ShimmerText";
export { UsageRing, type UsageRingProps, type UsageRingTone, usageRingTone } from "./UsageRing";
export { WaitRing, type WaitRingProps, waitFinishDateLabel, waitRemainingLabel } from "./WaitRing";
export { WorkspaceLifecycleLane, type WorkspaceLifecycleLaneProps } from "./WorkspaceLifecycleLane";
export {
    WorkspaceLifecycleNotice,
    type WorkspaceLifecycleNoticeProps,
    type WorkspaceLifecycleNoticeSize,
    type WorkspaceLifecyclePhase,
} from "./WorkspaceLifecycleNotice";
export { Switch, type SwitchProps, type SwitchSize } from "./Switch";
export { Checkbox, type CheckboxProps } from "./Checkbox";
export {
    SegmentedControl,
    type SegmentedControlProps,
    type SegmentedControlSegment,
    type SegmentedControlSize,
} from "./SegmentedControl";
export {
    SegmentedProgress,
    type SegmentedProgressProps,
    type SegmentedProgressSegment,
    type SegmentedProgressState,
} from "./SegmentedProgress";
export { Banner, type BannerAction, type BannerProps, type BannerTone } from "./Banner";
export {
    EmptyState,
    type EmptyStateAction,
    type EmptyStateProps,
    type EmptyStateSize,
} from "./EmptyState";
export { type TabItem, Tabs, type TabsProps, type TabsSize } from "./Tabs";
export { TabbedPane, type TabbedPaneProps } from "./TabbedPane";
export {
    DeferredPane,
    type DeferredPaneCurrent,
    type DeferredPanePending,
    type DeferredPaneProps,
} from "./DeferredPane";
export { RetainedViews, type RetainedView, type RetainedViewsProps } from "./RetainedViews";
export { TransferZone, type TransferZoneProps } from "./TransferZone";
export {
    TRANSFER_ZONE_ATTRIBUTE,
    type TabTransferTarget,
    type TransferZoneState,
} from "./tabTransfer";
export { Toolbar, type ToolbarProps, type ToolbarSearch } from "./Toolbar";
export { Menu, type MenuItem, type MenuProps } from "./Menu";
export { MenuButton, type MenuButtonProps } from "./MenuButton";
export { Modal, type ModalProps, type ModalSize, type ModalTone } from "./Modal";
export { ModalOverlay, type ModalOverlayProps } from "./ModalOverlay";
export {
    IMAGE_CROP_MAX_ZOOM,
    imageCropClamp,
    imageCropEdge,
    imageCropInitial,
    imageCropOpen,
    imageCropPan,
    imageCropRegion,
    imageCropZoom,
    type ImageCropRegion,
    type ImageCropSize,
    type ImageCropSource,
    type ImageCropView,
} from "./imageCrop";
export {
    PROFILE_PHOTO_CROP_FRAME,
    PROFILE_PHOTO_CROP_STAGE,
    ProfilePhotoCropDialog,
    type ProfilePhotoCropDialogProps,
    type ProfilePhotoCropSource,
} from "./ProfilePhotoCropDialog";
export { CommandPalette, type CommandPaletteProps } from "./CommandPalette";
export {
    CommandPaletteResults,
    commandPaletteResultsRows,
    type CommandPaletteCommandRow,
    type CommandPaletteControlRow,
    type CommandPaletteResultsAvatar,
    type CommandPaletteResultsProps,
    type CommandPaletteResultsRow,
    type CommandPaletteResultsSection,
    type CommandPaletteRowEmphasis,
} from "./CommandPaletteResults";
export { FormRow, type FormRowAlign, type FormRowLayout, type FormRowProps } from "./FormRow";
export {
    DataTable,
    type DataTableAlign,
    type DataTableColumn,
    type DataTableProps,
    type DataTableRow,
} from "./DataTable";
export {
    type StatDelta,
    StatTile,
    type StatTileProps,
    type StatTone,
    type StatTrend,
} from "./StatTile";
export { AssistantMark, type AssistantMarkName, type AssistantMarkProps } from "./AssistantMark";
export { CastMascot, type CastMascotFrames, type CastMascotMood, type CastMascotProps } from "./CastMascot";
export {
    BuildProgressPanel,
    type BuildProgressPanelProps,
    type BuildProgressStatus,
} from "./BuildProgressPanel";
export { type Availability, StatusPicker, type StatusPickerProps } from "./StatusPicker";
export {
    type SearchResultAvatar,
    type SearchResultGroup,
    type SearchResultItem,
    SearchResults,
    type SearchResultsProps,
    type SearchResultsVariant,
    type SearchResultType,
} from "./SearchResults";
export {
    MediaGallery,
    type MediaGalleryProps,
    type MediaItem,
    type MediaKind,
} from "./MediaGallery";
export {
    FileAttachment,
    type FileAttachmentKind,
    type FileAttachmentProps,
    type FileAttachmentVariant,
} from "./FileAttachment";
export { ResultCard, type ResultCardProps } from "./ResultCard";
export {
    ConversationMedia,
    MediaImageTile,
    MediaVideoTile,
    type ConversationMediaProps,
    type MediaImageTileProps,
    type MediaVideoTileProps,
} from "./ConversationMedia";
export { type EmojiItem, EmojiPicker, type EmojiPickerProps } from "./EmojiPicker";
export {
    QuickActionsCard,
    type QuickActionsCardItem,
    type QuickActionsCardProps,
} from "./QuickActionsCard";
export { ZoomIndicator } from "./ZoomIndicator";
export {
    VerityHarnessInboxPage,
    type VerityHarnessInboxAnswerMap,
    type VerityHarnessInboxPageProps,
} from "./pages/inbox/VerityHarnessInboxPage";
export { REORDERING_LIST_STATIC, ReorderingList, type ReorderingListProps } from "./ReorderingList";
export {
    VerityHarnessSettingsSection,
    VerityHarnessSettingsShell,
    type VerityHarnessSettingsCategory,
    type VerityHarnessSettingsSectionProps,
    type VerityHarnessSettingsShellProps,
} from "./pages/settings/VerityHarnessSettingsShell";
export {
    VerityHarnessGeneralSettings,
    type VerityHarnessAppearanceChoice,
    type VerityHarnessGeneralSettingsProps,
    type VerityHarnessScrollbarVisibilityChoice,
} from "./pages/settings/VerityHarnessGeneralSettings";
export {
    VerityHarnessDebugSettings,
    type VerityHarnessDebugSettingsProps,
    type VerityHarnessDebugTarget,
} from "./pages/settings/VerityHarnessDebugSettings";
export {
    VerityHarnessDebugLogPanel,
    type VerityHarnessDebugLogPanelEntry,
    type VerityHarnessDebugLogPanelProps,
} from "./pages/settings/VerityHarnessDebugLogPanel";
export {
    VerityHarnessInstructionsSettings,
    type VerityHarnessInstructionDocument,
    type VerityHarnessInstructionsSettingsProps,
} from "./pages/settings/VerityHarnessInstructionsSettings";
export {
    VerityHarnessProviderSettings,
    type VerityHarnessProviderModelRow,
    type VerityHarnessProviderRow,
    type VerityHarnessProviderSettingsProps,
    type VerityHarnessProviderStatus,
} from "./pages/settings/VerityHarnessProviderSettings";
export {
    VerityHarnessFileTierSettings,
    type VerityHarnessFileTierMoveDirection,
    type VerityHarnessFileTierRow,
    type VerityHarnessFileTierSettingsProps,
} from "./pages/settings/VerityHarnessFileTierSettings";
export {
    VerityHarnessSecretSettings,
    type VerityHarnessSecretCreateInput,
    type VerityHarnessSecretRow,
    type VerityHarnessSecretSettingsProps,
} from "./pages/settings/VerityHarnessSecretSettings";
export {
    VerityHarnessSecretCreateDialog,
    type VerityHarnessSecretCreateDialogProps,
    type VerityHarnessSecretCreateDraft,
    type VerityHarnessSecretVariableDraft,
} from "./pages/settings/VerityHarnessSecretCreateDialog";
export {
    VerityHarnessProfileSettings,
    type VerityHarnessProfileSettingsPhoto,
    type VerityHarnessProfileSettingsProps,
} from "./pages/settings/VerityHarnessProfileSettings";
export {
    VerityHarnessStateSettings,
    type VerityHarnessStateDocument,
    type VerityHarnessStateSettingsProps,
} from "./pages/settings/VerityHarnessStateSettings";
export {
    VerityHarnessUsageSettings,
    type VerityHarnessUsageSettingsProps,
    type VerityHarnessUsageProviderRow,
} from "./pages/settings/VerityHarnessUsageSettings";
export { providerAccountName } from "./pages/settings/providerAccountName";
export { ConnectionShell, type ConnectionShellItem } from "./ConnectionShell";
export { ConnectionSurface } from "./ConnectionSurface";
export {
    WorkFloaty,
    type WorkFloatyMark,
    type WorkFloatyProps,
    type WorkFloatyRow,
    type WorkFloatyTrailing,
} from "./WorkFloaty";
export { ChangeStats, type ChangeStatsProps } from "./ChangeStats";
export { FileChangeDiff, type FileChangeDiffProps } from "./FileChangeDiff";
export { WorkTabControls, type WorkTabControlsProps } from "./WorkTabControls";
export { ConversationSummaryRow, type ConversationSummaryRowProps } from "./ConversationSummaryRow";
export {
    MakeStuffIntro,
    MakeStuffView,
    type MakeStuffIntroProps,
    type MakeStuffStage,
    type MakeStuffViewProps,
} from "./MakeStuffView";
export { WorkTranscript, type WorkTranscriptRow, type WorkTranscriptProps } from "./WorkTranscript";
export {
    DataDisclosure,
    type DataDisclosureGroup,
    type DataDisclosureProps,
} from "./DataDisclosure";
