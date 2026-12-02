import { useCallback, useEffect, useRef, useState } from "react";
import "./Documents.css";

const API_BASE_URL = "http://localhost:5000";
const MAX_FILE_SIZE = 5 * 1024 * 1024;

function formatUploadDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

async function requestDocuments(token) {
  const response = await fetch(`${API_BASE_URL}/api/documents`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (response.status === 401) return { unauthorized: true, documents: [] };

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Could not load your documents.");
  }

  return {
    unauthorized: false,
    documents: Array.isArray(data.documents) ? data.documents : [],
  };
}

function Documents({ active, token, onUnauthorized }) {
  const [documents, setDocuments] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [listError, setListError] = useState("");
  const [validationError, setValidationError] = useState("");
  const [uploadMessage, setUploadMessage] = useState(null);
  const fileInputRef = useRef(null);

  const refreshDocuments = useCallback(async () => {
    setIsLoading(true);
    setListError("");

    try {
      const result = await requestDocuments(token);
      if (result.unauthorized) {
        onUnauthorized();
        return;
      }
      setDocuments(result.documents);
    } catch (error) {
      setListError(error.message || "Could not load your documents.");
    } finally {
      setIsLoading(false);
    }
  }, [onUnauthorized, token]);

  useEffect(() => {
    if (!active) return undefined;

    let activeRequest = true;

    requestDocuments(token)
      .then((result) => {
        if (!activeRequest) return;
        if (result.unauthorized) {
          onUnauthorized();
          return;
        }
        setDocuments(result.documents);
      })
      .catch((error) => {
        if (activeRequest)
          setListError(error.message || "Could not load your documents.");
      })
      .finally(() => {
        if (activeRequest) setIsLoading(false);
      });

    return () => {
      activeRequest = false;
    };
  }, [active, onUnauthorized, token]);

  const handleFileChange = (event) => {
    const file = event.target.files?.[0] ?? null;
    setUploadMessage(null);
    setValidationError("");

    if (!file) {
      setSelectedFile(null);
      return;
    }

    if (
      !file.name.toLowerCase().endsWith(".pdf") ||
      file.type !== "application/pdf"
    ) {
      setSelectedFile(null);
      setValidationError("Choose a PDF file in application/pdf format.");
      event.target.value = "";
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      setSelectedFile(null);
      setValidationError("The PDF must be 5 MB or smaller.");
      event.target.value = "";
      return;
    }

    setSelectedFile(file);
  };

  const handleUpload = async (event) => {
    event.preventDefault();
    if (!selectedFile || isUploading) return;

    setIsUploading(true);
    setUploadMessage(null);

    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const response = await fetch(`${API_BASE_URL}/api/documents/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });

      if (response.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "The PDF could not be uploaded.");
      }

      setUploadMessage({
        type: "success",
        text: `${data.document?.filename || selectedFile.name} uploaded successfully.`,
      });
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await refreshDocuments();
    } catch (error) {
      setUploadMessage({
        type: "error",
        text:
          error.message || "The PDF could not be uploaded. Please try again.",
      });
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <section
      className="documents-view"
      id="documents-panel"
      role="region"
      aria-label="My Documents"
      hidden={!active}
      aria-hidden={!active}
      tabIndex={0}
    >
      <div className="documents-content">
        <div className="documents-heading">
          <div>
            <h2>My Documents</h2>
            <p>Upload a PDF policy document to keep it with your account.</p>
          </div>
          {!isLoading && !listError && (
            <span className="documents-count">
              {documents.length}{" "}
              {documents.length === 1 ? "document" : "documents"}
            </span>
          )}
        </div>

        <form className="document-upload" onSubmit={handleUpload}>
          <label className="document-file-label" htmlFor="document-file">
            Choose a PDF
          </label>
          <input
            ref={fileInputRef}
            id="document-file"
            name="file"
            type="file"
            accept="application/pdf,.pdf"
            aria-invalid={Boolean(validationError)}
            aria-describedby="document-file-hint document-file-error"
            onChange={handleFileChange}
            disabled={isUploading}
          />
          <p className="document-file-hint" id="document-file-hint">
            PDF files only. Maximum size: 5 MB.
          </p>
          <p
            className="document-validation"
            id="document-file-error"
            role="alert"
          >
            {validationError}
          </p>
          {selectedFile && (
            <p className="document-selected-file">
              Selected: {selectedFile.name}
            </p>
          )}
          <button
            className="document-upload-button"
            type="submit"
            disabled={!selectedFile || isUploading}
          >
            {isUploading ? (
              <>
                <span className="document-spinner" aria-hidden="true" />
                Uploading PDF...
              </>
            ) : (
              "Upload PDF"
            )}
          </button>
          <p
            className="document-upload-message"
            role="status"
            aria-live="polite"
          >
            {uploadMessage && (
              <span className={`document-message-${uploadMessage.type}`}>
                {uploadMessage.text}
              </span>
            )}
          </p>
        </form>

        <div className="document-list-heading">
          <h3>Your uploaded files</h3>
          <button
            className="document-refresh-button"
            type="button"
            onClick={refreshDocuments}
            disabled={isLoading || isUploading}
          >
            Refresh list
          </button>
        </div>

        {isLoading ? (
          <div className="document-loading" role="status">
            <span className="document-spinner" aria-hidden="true" />
            Loading your documents...
          </div>
        ) : listError ? (
          <div className="document-list-error" role="alert">
            <p>{listError}</p>
            <button type="button" onClick={refreshDocuments}>
              Try again
            </button>
          </div>
        ) : documents.length === 0 ? (
          <div className="document-empty-state">
            <h3>No documents yet</h3>
            <p>Choose a PDF above to add your first document.</p>
          </div>
        ) : (
          <ul className="document-list" aria-label="Uploaded documents">
            {documents.map((document) => (
              <li className="document-row" key={document.id}>
                <div className="document-name">
                  <span className="document-file-mark" aria-hidden="true">
                    PDF
                  </span>
                  <span title={document.filename}>{document.filename}</span>
                </div>
                <div className="document-detail">
                  <span className="document-detail-label">Status</span>
                  <span className={`document-status status-${document.status}`}>
                    {document.status || "Unknown"}
                  </span>
                </div>
                <div className="document-detail">
                  <span className="document-detail-label">Uploaded</span>
                  <time dateTime={document.created_at || undefined}>
                    {formatUploadDate(document.created_at)}
                  </time>
                </div>
                <div className="document-detail">
                  <span className="document-detail-label">Chunks</span>
                  <span>
                    {Number.isInteger(document.chunk_count)
                      ? document.chunk_count
                      : "Not available"}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export default Documents;
