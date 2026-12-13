import { useEffect, useRef, useState } from 'react';
import { Bug, FileImage, Lightbulb, MessageSquareText, Paperclip, Video, X } from 'lucide-react';

const MAX_FEEDBACK_DETAILS_LENGTH = 600;
const MAX_FEEDBACK_ATTACHMENTS = 3;
const MAX_FEEDBACK_IMAGE_SIZE = 5 * 1024 * 1024;
const MAX_FEEDBACK_VIDEO_SIZE = 10 * 1024 * 1024;
const MAX_FEEDBACK_ATTACHMENT_TOTAL_SIZE = 10 * 1024 * 1024;
const MAX_FEEDBACK_VIDEO_DURATION_SECONDS = 15;
const FEEDBACK_ATTACHMENT_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4'
};

const FEEDBACK_ATTACHMENT_ACCEPT = Object.entries(FEEDBACK_ATTACHMENT_TYPES)
  .flatMap(([extension, contentType]) => [extension, contentType])
  .join(',');

function formatFileSize(size) {
  return size >= 1024 * 1024
    ? `${(size / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(size / 1024))} KB`;
}

function getFileExtension(filename) {
  const dotIndex = filename.lastIndexOf('.');
  return dotIndex >= 0 ? filename.slice(dotIndex).toLowerCase() : '';
}

function readVideoDuration(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';

    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      URL.revokeObjectURL(url);
    };

    video.onloadedmetadata = () => {
      const duration = video.duration;
      cleanup();
      resolve(duration);
    };
    video.onerror = () => {
      cleanup();
      reject(new Error('Could not read this MP4. Choose a valid video file.'));
    };
    video.src = url;
  });
}

export function FeedbackControl() {
  const [isOpen, setIsOpen] = useState(false);
  const [type, setType] = useState('bug');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [status, setStatus] = useState(null);
  const [isSending, setIsSending] = useState(false);
  const [isValidatingAttachments, setIsValidatingAttachments] = useState(false);
  const controlRef = useRef(null);
  const attachmentInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;

    const handlePointerDown = event => {
      if (!controlRef.current?.contains(event.target)) setIsOpen(false);
    };
    const handleKeyDown = event => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleSubmit = async event => {
    event.preventDefault();
    setStatus(null);
    setIsSending(true);

    try {
      const attachmentPayload = await Promise.all(attachments.map(async file => ({
        filename: file.name,
        contentType: FEEDBACK_ATTACHMENT_TYPES[getFileExtension(file.name)],
        data: new Uint8Array(await file.arrayBuffer())
      })));
      const result = await window.hollowrun.submitFeedback({
        type,
        title: title.trim(),
        details: details.trim(),
        attachments: attachmentPayload
      });
      if (result?.success !== true) {
        setStatus({
          type: 'error',
          message: result?.message || 'Could not send feedback. Please try again.'
        });
        return;
      }
      setTitle('');
      setDetails('');
      setAttachments([]);
      setStatus({ type: 'success', message: 'Thanks, your feedback was sent.' });
    } catch (error) {
      setStatus({ type: 'error', message: error.message || 'Could not send feedback. Please try again.' });
    } finally {
      setIsSending(false);
    }
  };

  const handleAttachmentSelect = async event => {
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = '';
    if (selectedFiles.length === 0) return;

    const unsupported = selectedFiles.find(file => {
      return !FEEDBACK_ATTACHMENT_TYPES[getFileExtension(file.name)];
    });
    if (unsupported) {
      setStatus({ type: 'error', message: 'Use PNG, JPG, WEBP images or MP4 video.' });
      return;
    }

    if (selectedFiles.some(file => {
      const limit = getFileExtension(file.name) === '.mp4'
        ? MAX_FEEDBACK_VIDEO_SIZE
        : MAX_FEEDBACK_IMAGE_SIZE;
      return file.size === 0 || file.size > limit;
    })) {
      setStatus({ type: 'error', message: 'Images: max 5 MB. MP4: max 10 MB and 15 seconds.' });
      return;
    }

    const nextAttachments = [...attachments];
    const newFiles = [];
    for (const file of selectedFiles) {
      if (!nextAttachments.some(existing => (
        existing.name === file.name
        && existing.size === file.size
        && existing.lastModified === file.lastModified
      ))) {
        nextAttachments.push(file);
        newFiles.push(file);
      }
    }

    if (nextAttachments.length > MAX_FEEDBACK_ATTACHMENTS) {
      setStatus({ type: 'error', message: `Attach up to ${MAX_FEEDBACK_ATTACHMENTS} files.` });
      return;
    }
    if (nextAttachments.reduce((total, file) => total + file.size, 0) > MAX_FEEDBACK_ATTACHMENT_TOTAL_SIZE) {
      setStatus({ type: 'error', message: 'Attachments must total 10 MB or less.' });
      return;
    }

    try {
      const videos = newFiles.filter(file => getFileExtension(file.name) === '.mp4');
      if (videos.length > 0) setIsValidatingAttachments(true);
      for (const file of videos) {
        const duration = await readVideoDuration(file);
        if (!Number.isFinite(duration) || duration <= 0 || duration > MAX_FEEDBACK_VIDEO_DURATION_SECONDS) {
          throw new Error('MP4 videos must be 15 seconds or shorter.');
        }
      }
      setAttachments(nextAttachments);
      setStatus(null);
    } catch (error) {
      setStatus({ type: 'error', message: error.message || 'Could not validate the attachment.' });
    } finally {
      setIsValidatingAttachments(false);
    }
  };

  const removeAttachment = index => {
    setAttachments(current => current.filter((_file, fileIndex) => fileIndex !== index));
    setStatus(null);
  };

  return (
    <div className="feedback-control" ref={controlRef}>
      <button
        type="button"
        className="feedback-titlebar-button"
        aria-expanded={isOpen}
        aria-controls="feedback-popover"
        onClick={() => {
          setIsOpen(open => !open);
          setStatus(null);
        }}
      >
        <MessageSquareText size={14} aria-hidden="true" />
        <span>Send feedback</span>
      </button>

      {isOpen && (
        <div className="feedback-backdrop" onClick={() => setIsOpen(false)}>
          <section
            className="feedback-popover"
            id="feedback-popover"
            role="dialog"
            aria-modal="true"
            aria-labelledby="feedback-heading"
            onClick={event => event.stopPropagation()}
          >
            <div className="feedback-popover-heading">
              <div className="feedback-heading-icon"><MessageSquareText size={16} aria-hidden="true" /></div>
              <div>
                <h2 id="feedback-heading">Send feedback</h2>
                <p>Your report goes directly to HollowRun.</p>
              </div>
              <button
                type="button"
                className="feedback-close-button"
                aria-label="Close feedback"
                onClick={() => setIsOpen(false)}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <div className="feedback-type-picker" role="group" aria-label="Feedback type">
              <button
                type="button"
                className={`feedback-type-option ${type === 'bug' ? 'selected' : ''}`}
                aria-pressed={type === 'bug'}
                onClick={() => {
                  setType('bug');
                  setStatus(null);
                }}
              >
                <Bug size={15} aria-hidden="true" />
                <span>Bug report</span>
              </button>
              <button
                type="button"
                className={`feedback-type-option ${type === 'feature' ? 'selected' : ''}`}
                aria-pressed={type === 'feature'}
                onClick={() => {
                  setType('feature');
                  setStatus(null);
                }}
              >
                <Lightbulb size={15} aria-hidden="true" />
                <span>Feature request</span>
              </button>
            </div>

            <form className="feedback-form" onSubmit={handleSubmit}>
              <label htmlFor="feedback-title">Title</label>
              <input
                id="feedback-title"
                type="text"
                value={title}
                maxLength={120}
                placeholder={type === 'feature' ? 'What would you like to see?' : 'What went wrong?'}
                autoComplete="off"
                autoFocus
                onChange={event => {
                  setTitle(event.target.value);
                  setStatus(null);
                }}
              />

              <label htmlFor="feedback-details">Details</label>
              <textarea
                id="feedback-details"
                value={details}
                maxLength={MAX_FEEDBACK_DETAILS_LENGTH}
                placeholder={type === 'feature'
                  ? 'Describe your idea and how it would help.'
                  : 'Describe what happened and how to reproduce it, if you can.'}
                rows={4}
                onChange={event => {
                  setDetails(event.target.value);
                  setStatus(null);
                }}
              />
              <div className="feedback-character-count">{details.length}/{MAX_FEEDBACK_DETAILS_LENGTH}</div>

              <div className="feedback-attachments">
                <div className="feedback-attachments-heading">
                  <span className="feedback-attachments-label">
                    Attachments <span>optional ({attachments.length}/{MAX_FEEDBACK_ATTACHMENTS})</span>
                  </span>
                  <button
                    type="button"
                    className="feedback-attachment-add"
                    disabled={attachments.length >= MAX_FEEDBACK_ATTACHMENTS || isSending || isValidatingAttachments}
                    onClick={() => attachmentInputRef.current?.click()}
                  >
                    <Paperclip size={13} aria-hidden="true" />
                    <span>{isValidatingAttachments ? 'Checking' : 'Add files'}</span>
                  </button>
                  <input
                    ref={attachmentInputRef}
                    className="feedback-attachment-input"
                    type="file"
                    multiple
                    accept={FEEDBACK_ATTACHMENT_ACCEPT}
                    onChange={handleAttachmentSelect}
                    aria-label="Choose feedback attachments"
                  />
                </div>
                {attachments.length > 0 && (
                  <ul className="feedback-attachment-list">
                    {attachments.map((file, index) => {
                      const AttachmentIcon = getFileExtension(file.name) === '.mp4' ? Video : FileImage;
                      return (
                        <li key={`${file.name}-${file.size}-${file.lastModified}`}>
                          <div className="feedback-attachment-file">
                            <AttachmentIcon size={14} aria-hidden="true" />
                            <span title={file.name}>{file.name}</span>
                            <small>{formatFileSize(file.size)}</small>
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove ${file.name}`}
                            disabled={isSending}
                            onClick={() => removeAttachment(index)}
                          >
                            <X size={13} aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <p className="feedback-sentry-note">
                Your report and any attached files go to HollowRun&rsquo;s Sentry project.
              </p>
              {status && <div className={`feedback-status ${status.type}`} role="status">{status.message}</div>}

              <button
                type="submit"
                className="feedback-submit-button"
                disabled={!title.trim() || !details.trim() || isSending || isValidatingAttachments}
              >
                <span>{isSending ? 'Sending...' : 'Send feedback'}</span>
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
