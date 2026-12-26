import React, { useState, useEffect, useRef, useCallback } from 'react';
import './App.css';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'https://indus-school-hostel.onrender.com').replace(/\/+$/, '');
const MAX_MEDIA_SIZE = 20 * 1024 * 1024;
const BLOCKED_NOTIFICATION_MESSAGE = 'Notifications are blocked on this device. In Chrome, open Settings > Site settings > Notifications and allow this site. For an installed shortcut, also check Android Settings > Apps > Hostel 360 > Notifications. Reopen the app and tap Enable notifications again.';
const SUPPORTED_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const SCHOOL_CATEGORIES = ['Sumeru House', 'Nilagiri House', 'Aravalli House', 'Kailash House', 'Himadri House', 'Vindya House', 'Sahyadri House'];
const HOSTEL_CATEGORIES = ['Electrical', 'Plumbing', 'Civil/Tile', 'AC', 'Carpentry', 'Cleaning', 'Pest Control', 'Sick Room', 'Dining Hall', 'Dormitory', 'Others'];

const getRequestCategoryGroup = request => (
  request.categoryGroup || (SCHOOL_CATEGORIES.includes(request.category) || request.category === 'School' ? 'School' : 'Hostel')
);

const CategoryGroupButtons = ({ selectedGroup, onSelect, ariaLabel }) => (
  <div className="report-category-group-buttons" role="group" aria-label={ariaLabel}>
    <button
      type="button"
      className="report-category-group-button school"
      aria-pressed={selectedGroup === 'School'}
      onClick={() => onSelect('School')}
    >School</button>
    <button
      type="button"
      className="report-category-group-button hostel"
      aria-pressed={selectedGroup === 'Hostel'}
      onClick={() => onSelect('Hostel')}
    >Hostel</button>
  </div>
);

const readApiJson = async (response, action) => {
  const responseText = await response.text();
  try {
    return responseText ? JSON.parse(responseText) : null;
  } catch {
    const isHtml = response.headers.get('content-type')?.includes('text/html') || /^\s*</.test(responseText);
    const detail = isHtml
      ? 'The server returned a webpage instead of API data. Deploy the updated backend and verify VITE_API_BASE_URL points to it.'
      : 'The server returned an invalid response.';
    throw new Error(`${action}: ${detail} (HTTP ${response.status}).`);
  }
};

const urlBase64ToUint8Array = (base64String) => {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  return Uint8Array.from(rawData, character => character.charCodeAt(0));
};

const areKeysEqual = (currentKey, configuredKey) => {
  if (!currentKey || currentKey.byteLength !== configuredKey.byteLength) return false;
  const currentBytes = new Uint8Array(currentKey);
  return configuredKey.every((byte, index) => byte === currentBytes[index]);
};

const formatDMYDate = (dateString) => {
  if (!dateString) return 'N/A';
  if (typeof dateString === 'string' && dateString.includes('-')) {
    try {
      const [datePart, timePart] = dateString.split('T');
      const [year, month, day] = datePart.split('-');
      if (year && month && day) {
        let formattedTime = '';
        if (timePart) {
          const timeClean = timePart.split('.')[0];
          const [h, m] = timeClean.split(':');
          let hours = parseInt(h, 10);
          const ampm = hours >= 12 ? 'pm' : 'am';
          hours = hours % 12;
          hours = hours ? hours : 12;
          formattedTime = `, ${String(hours).padStart(2, '0')}:${m} ${ampm}`;
        }
        return `${day}/${month}/${year}${formattedTime}`;
      }
    } catch (e) {}
  }
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'pm' : 'am';
  hours = hours % 12;
  hours = hours ? hours : 12;
  return `${day}/${month}/${year}, ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
};

const formatLiveClock = (date) => {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'pm' : 'am';
  hours = hours % 12;
  hours = hours ? hours : 12;
  return `${day}/${month}/${year}, ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
};

function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [userRole, setUserRole] = useState('');
  const [loginData, setLoginData] = useState({ username: '', password: '' });
  const [loginError, setLoginError] = useState('');
  const [activeTab, setActiveTab] = useState('admin-dashboard');
  const [requests, setRequests] = useState([]);
  const [isLoadingRequests, setIsLoadingRequests] = useState(false);
  const [requestLoadError, setRequestLoadError] = useState('');
  const [stats, setStats] = useState({ new: 0, accepted: 0, inProgress: 0, completed: 0 });
  const [newComplaintsFilterGroup, setNewComplaintsFilterGroup] = useState('Hostel');
  const [newComplaintsFilterCategory, setNewComplaintsFilterCategory] = useState('All');
  const [workInProgressFilterGroup, setWorkInProgressFilterGroup] = useState('Hostel');
  const [workInProgressFilterCategory, setWorkInProgressFilterCategory] = useState('All');
  const [completedFilterGroup, setCompletedFilterGroup] = useState('Hostel');
  const [completedFilterCategory, setCompletedFilterCategory] = useState('All');
  const [completedDeleteCategoryGroup, setCompletedDeleteCategoryGroup] = useState('Hostel');
  const [completedDeleteCategory, setCompletedDeleteCategory] = useState('All');
  const [isDeletingCompleted, setIsDeletingCompleted] = useState(false);
  const [submittedRequest, setSubmittedRequest] = useState(null);
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [reportError, setReportError] = useState('');

  const [formData, setFormData] = useState({
    categoryGroup: 'Hostel',
    category: 'Electrical',
    location: '',
    problemDescription: '',
    reportedByName: '',
    reportedByMobile: '',
    reportedAt: '',
    urgencyLevel: 'Medium',
    photo: null,
    video: null
  });

  const [completionData, setCompletionData] = useState({});
  const [updatingRequests, setUpdatingRequests] = useState({});
  const [selectedTechs, setSelectedTechs] = useState({});
  const [dbStats, setDbStats] = useState({ requests: 0 });
  const [pushStatus, setPushStatus] = useState('');
  const [isEnablingPush, setIsEnablingPush] = useState(false);
  const [currentTime, setCurrentTime] = useState('');
  const [cameraStream, setCameraStream] = useState(null);
  const [cameraError, setCameraError] = useState('');
  const [completionCameraStream, setCompletionCameraStream] = useState(null);
  const [completionCameraRequestId, setCompletionCameraRequestId] = useState(null);
  const [completionCameraMode, setCompletionCameraMode] = useState(null);
  const [completionCameraError, setCompletionCameraError] = useState('');
  const [completionCameraFacingMode, setCompletionCameraFacingMode] = useState('environment');
  const [isRecordingCompletionVideo, setIsRecordingCompletionVideo] = useState(false);
  const [backupKey, setBackupKey] = useState('');
  const [isBackupKeyVisible, setIsBackupKeyVisible] = useState(false);
  const [backupStatus, setBackupStatus] = useState('');
  const [isHandlingBackup, setIsHandlingBackup] = useState(false);
  const [monthlyBackups, setMonthlyBackups] = useState([]);
  const cameraVideoRef = useRef(null);
  const reportCameraSessionRef = useRef(0);
  const reportVideoInputRef = useRef(null);
  const completionCameraVideoRef = useRef(null);
  const completionRecorderRef = useRef(null);
  const completionCameraSessionRef = useRef(0);
  const restoreBackupInputRef = useRef(null);
  const apiWarmupAtRef = useRef(0);

  const warmApi = useCallback(() => {
    const now = Date.now();
    if (now - apiWarmupAtRef.current < 60_000) return;

    apiWarmupAtRef.current = now;
    fetch(`${API_BASE_URL}/`)
      .then(response => {
        if (!response.ok) throw new Error(`Warm-up request failed with HTTP ${response.status}.`);
      })
      .catch(error => {
        apiWarmupAtRef.current = 0;
        console.error('Unable to warm the complaints API:', error);
      });
  }, []);

  useEffect(() => {
    warmApi();
  }, [warmApi]);

  useEffect(() => {
    const updateISTClock = () => {
      const now = new Date();
      setCurrentTime(formatLiveClock(now));
    };
    updateISTClock();
    const interval = setInterval(updateISTClock, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    let active = true;
    const handleServiceWorkerMessage = (event) => {
      if (
        event.data?.type === 'PUSH_NOTIFICATION_COUNT' &&
        Number.isSafeInteger(event.data.count) &&
        event.data.count >= 0
      ) {
        const badgeUpdate = event.data.count > 0
          ? navigator.setAppBadge?.(event.data.count)
          : navigator.clearAppBadge?.();
        badgeUpdate?.catch(error => {
          console.warn('Unable to update the app notification badge:', error);
        });
      }
    };

    navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
    navigator.serviceWorker.register('/service-worker.js')
      .then(() => navigator.serviceWorker.ready)
      .then(registration => {
        if (active) registration.active?.postMessage({ type: 'GET_PUSH_NOTIFICATION_COUNT' });
      })
      .catch(error => {
        console.error('Unable to initialize push notifications:', error);
      });

    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage);
    };
  }, []);

  useEffect(() => {
    if (!cameraStream || !cameraVideoRef.current) return undefined;
    const videoElement = cameraVideoRef.current;
    videoElement.srcObject = cameraStream;
    videoElement.muted = true;
    videoElement.playsInline = true;
    const playPreview = () => {
      videoElement.play().catch(error => {
        console.error('Unable to start camera preview:', error);
        setCameraError('Camera preview could not start. Tap the preview, or check camera permissions.');
      });
    };
    videoElement.addEventListener('loadedmetadata', playPreview);
    playPreview();
    return () => {
      videoElement.removeEventListener('loadedmetadata', playPreview);
      cameraStream.getTracks().forEach(track => track.stop());
      videoElement.srcObject = null;
    };
  }, [cameraStream]);

  useEffect(() => {
    if (!completionCameraStream || !completionCameraVideoRef.current) return undefined;
    const videoElement = completionCameraVideoRef.current;
    videoElement.srcObject = completionCameraStream;
    videoElement.play().catch(error => {
      console.error('Unable to start completion camera preview:', error);
      setCompletionCameraError('Camera preview could not start. Check browser permissions.');
    });
    return () => {
      completionCameraStream.getTracks().forEach(track => track.stop());
      videoElement.srcObject = null;
    };
  }, [completionCameraStream]);

  const fetchData = async () => {
    setIsLoadingRequests(true);
    setRequestLoadError('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/requests`);
      const result = await response.json();
      if (!response.ok || !result?.success || !Array.isArray(result.data)) {
        throw new Error(result?.error || 'Could not load complaints.');
      }

      setRequests(result.data);
      const requestStats = result.stats || { new: 0, accepted: 0, inProgress: 0, completed: 0 };
      setStats(requestStats);
      if (typeof navigator.setAppBadge === 'function') {
        navigator.setAppBadge(requestStats.new).catch(error => {
          console.warn('Unable to update installed app badge:', error);
        });
      }
      setDbStats({ requests: result.data.length });
      if (result.data.length > 0) {
        setSubmittedRequest(previous => previous ?? result.data[0]);
      }
    } catch (error) {
      console.error('Error fetching data:', error);
      setRequestLoadError(error instanceof Error ? error.message : 'Could not load complaints.');
    } finally {
      setIsLoadingRequests(false);
    }
  };

  useEffect(() => {
    if (isLoggedIn) fetchData();
  }, [isLoggedIn]);

  const handleLoginSubmit = (event) => {
    event.preventDefault();
    const username = loginData.username.trim();
    const password = loginData.password;
    if (username === 'admin' && password === 'hostel360') {
      setUserRole('admin');
      setIsLoggedIn(true);
      setActiveTab('admin-dashboard');
      setLoginError('');
    } else if (username === 'staff' && password === 'user123') {
      setUserRole('user');
      setIsLoggedIn(true);
      setActiveTab('admin-dashboard');
      setLoginError('');
    } else {
      setLoginError('Incorrect username or password. Please try again.');
    }
  };

  const handleEnableNotifications = async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setPushStatus('Notifications not supported.');
      return;
    }
    if (Notification.permission === 'denied') {
      setPushStatus(BLOCKED_NOTIFICATION_MESSAGE);
      return;
    }
    setIsEnablingPush(true);
    setPushStatus('');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushStatus(permission === 'denied' ? BLOCKED_NOTIFICATION_MESSAGE : 'Allow notifications when your browser asks.');
        return;
      }
      const keyResponse = await fetch(`${API_BASE_URL}/api/push/public-key`);
      const keyResult = await readApiJson(keyResponse, 'Could not load notification setup');
      if (!keyResponse.ok || !keyResult?.success || !keyResult.publicKey) {
        throw new Error(keyResult?.error || 'The server did not provide a push notification key.');
      }
      await navigator.serviceWorker.register('/service-worker.js');
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      const applicationServerKey = urlBase64ToUint8Array(keyResult.publicKey);
      if (subscription && !areKeysEqual(subscription.options.applicationServerKey, applicationServerKey)) {
        await subscription.unsubscribe();
        subscription = null;
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      }
      const subscriptionResponse = await fetch(`${API_BASE_URL}/api/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON())
      });
      const subscriptionResult = await readApiJson(subscriptionResponse, 'Could not save this device for notifications');
      if (!subscriptionResponse.ok || !subscriptionResult?.success) {
        throw new Error(subscriptionResult?.error || 'The server could not save this device for notifications.');
      }
      registration.active?.postMessage({ type: 'GET_PUSH_NOTIFICATION_COUNT' });
      setPushStatus('Notifications enabled!');
      alert('Notifications enabled successfully!');
    } catch (err) {
      setPushStatus(err.message || 'Could not enable notifications.');
    } finally {
      setIsEnablingPush(false);
    }
  };

  const handleReportSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingReport) return;

    setIsSubmittingReport(true);
    setReportError('');
    const data = new FormData();
    Object.keys(formData).forEach(key => {
      if (formData[key]) data.append(key, formData[key]);
    });
    try {
      const res = await fetch(`${API_BASE_URL}/api/requests`, { method: 'POST', body: data });
      const result = await readApiJson(res, 'Could not submit the complaint');
      if (!res.ok || !result?.success) {
        throw new Error(result?.error || 'Could not submit the complaint.');
      }
      setSubmittedRequest(result.data);
      setActiveTab('success-screen');
      setFormData({ categoryGroup: 'Hostel', category: 'Electrical', location: '', problemDescription: '', reportedByName: '', reportedByMobile: '', reportedAt: '', urgencyLevel: 'Medium', photo: null, video: null });
      if (reportVideoInputRef.current) reportVideoInputRef.current.value = '';
      await fetchData();
    } catch (err) {
      console.error('Submission error:', err);
      setReportError(err.message || 'Could not reach the server. Please try again.');
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const handleReportVideoChange = (event) => {
    const video = event.target.files?.[0] || null;
    if (video && !SUPPORTED_VIDEO_TYPES.includes(video.type)) {
      setReportError('Choose an MP4, WebM, or MOV video.');
      event.target.value = '';
      return;
    }
    if (video && video.size > MAX_MEDIA_SIZE) {
      setReportError('Videos must be 20 MB or smaller.');
      event.target.value = '';
      return;
    }

    setReportError('');
    setFormData(previous => ({ ...previous, video }));
  };

  const startReportCamera = async () => {
    setCameraError('');
    if (!window.isSecureContext) {
      setCameraError('Camera access requires HTTPS or localhost.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('This browser does not support live camera access.');
      return;
    }
    const cameraSession = reportCameraSessionRef.current + 1;
    reportCameraSessionRef.current = cameraSession;
    cameraStream?.getTracks().forEach(track => track.stop());

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { exact: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      if (reportCameraSessionRef.current !== cameraSession) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      setCameraStream(stream);
    } catch (error) {
      if (reportCameraSessionRef.current !== cameraSession) return;
      console.error('Unable to open report camera:', error);
      if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
        setCameraError('Camera permission denied. Allow camera access in browser settings and try again.');
      } else if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
        setCameraError('No camera was found on this device.');
      } else if (error?.name === 'NotReadableError' || error?.name === 'TrackStartError') {
        setCameraError('The camera is busy in another app. Close it and try again.');
      } else if (error?.name === 'OverconstrainedError' || error?.name === 'ConstraintNotSatisfiedError') {
        setCameraError('The rear camera is unavailable on this device.');
      } else if (error?.name === 'NotSupportedError') {
        setCameraError('Camera access is not supported by this browser.');
      } else {
        setCameraError('Could not open the camera. Check permissions and try again.');
      }
    }
  };

  const captureReportPhoto = () => {
    const video = cameraVideoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      setCameraError('Camera preview is not ready yet. Please wait a moment and try again.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError('Photo could not be captured. Please try again.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => {
      if (!blob) {
        setCameraError('Photo could not be captured. Please try again.');
        return;
      }
      const photo = new File([blob], `complaint-${Date.now()}.jpg`, { type: 'image/jpeg' });
      setFormData(previous => ({ ...previous, photo }));
      closeReportCamera();
    }, 'image/jpeg', 0.9);
  };

  const closeReportCamera = () => {
    reportCameraSessionRef.current += 1;
    cameraStream?.getTracks().forEach(track => track.stop());
    setCameraStream(null);
    setCameraError('');
  };

  useEffect(() => () => {
    reportCameraSessionRef.current += 1;
    cameraStream?.getTracks().forEach(track => track.stop());
  }, []);

  const startCompletionCamera = async (requestId, mode, facingMode = completionCameraFacingMode) => {
    const cameraSession = completionCameraSessionRef.current + 1;
    const requestedFacingMode = mode === 'photo' ? 'environment' : facingMode;
    completionCameraSessionRef.current = cameraSession;
    setCompletionCameraRequestId(requestId);
    setCompletionCameraMode(mode);
    setCompletionCameraFacingMode(requestedFacingMode);
    setCompletionCameraError('');

    if (mode === 'photo' && !window.isSecureContext) {
      setCompletionCameraError('Camera access requires HTTPS or localhost.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCompletionCameraError('Camera capture is not supported by this browser.');
      return;
    }
    if (mode === 'video' && typeof window.MediaRecorder !== 'function') {
      setCompletionCameraError('Video recording is not supported by this browser. Try a different browser.');
      return;
    }

    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: mode === 'video',
          video: { facingMode: { exact: requestedFacingMode } }
        });
      } catch (error) {
        if (
          mode !== 'video' ||
          (error?.name !== 'OverconstrainedError' && error?.name !== 'ConstraintNotSatisfiedError')
        ) throw error;
        stream = await navigator.mediaDevices.getUserMedia({
          audio: mode === 'video',
          video: { facingMode: { ideal: requestedFacingMode } }
        });
      }
      if (completionCameraSessionRef.current !== cameraSession) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      setCompletionCameraStream(stream);
    } catch (error) {
      if (completionCameraSessionRef.current !== cameraSession) return;
      console.error('Unable to open completion camera:', error);
      if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
        setCompletionCameraError('Camera permission denied. Allow camera access in browser settings and try again.');
      } else if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
        setCompletionCameraError('No camera was found on this device.');
      } else if (error?.name === 'NotReadableError' || error?.name === 'TrackStartError') {
        setCompletionCameraError('The camera is busy in another app. Close it and try again.');
      } else if (
        mode === 'photo' &&
        (error?.name === 'OverconstrainedError' || error?.name === 'ConstraintNotSatisfiedError')
      ) {
        setCompletionCameraError('The rear camera is unavailable on this device.');
      } else if (error?.name === 'NotSupportedError') {
        setCompletionCameraError('Camera access is not supported by this browser.');
      } else {
        setCompletionCameraError('Could not open the camera. Check permissions and try again.');
      }
    }
  };

  const switchCompletionCamera = async (facingMode) => {
    if (
      isRecordingCompletionVideo ||
      completionCameraMode !== 'video' ||
      facingMode === completionCameraFacingMode ||
      !completionCameraRequestId ||
      !completionCameraMode
    ) return;

    completionCameraStream?.getTracks().forEach(track => track.stop());
    setCompletionCameraStream(null);
    await startCompletionCamera(completionCameraRequestId, completionCameraMode, facingMode);
  };

  const closeCompletionCamera = useCallback(() => {
    completionCameraSessionRef.current += 1;
    const session = completionRecorderRef.current;
    if (session) {
      session.cancelled = true;
      completionRecorderRef.current = null;
      if (session.recorder.state !== 'inactive') session.recorder.stop();
    }
    setIsRecordingCompletionVideo(false);
    setCompletionCameraStream(null);
    setCompletionCameraRequestId(null);
    setCompletionCameraMode(null);
    setCompletionCameraError('');
  }, []);

  const captureCompletionPhoto = () => {
    const requestId = completionCameraRequestId;
    const video = completionCameraVideoRef.current;
    if (!requestId || !video) return;
    if (!video.videoWidth || !video.videoHeight) {
      setCompletionCameraError('Camera preview is not ready yet. Please wait and try again.');
      return;
    }

    const cameraSession = completionCameraSessionRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCompletionCameraError('Photo could not be captured. Please try again.');
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => {
      if (completionCameraSessionRef.current !== cameraSession) return;
      if (!blob) {
        setCompletionCameraError('Photo could not be captured. Please try again.');
        return;
      }
      if (blob.size > MAX_MEDIA_SIZE) {
        setCompletionCameraError('Captured photo must be 20 MB or smaller.');
        return;
      }

      const photo = new File([blob], `completion-${Date.now()}.jpg`, { type: 'image/jpeg' });
      setCompletionData(previous => ({
        ...previous,
        [requestId]: { ...(previous[requestId] || {}), completionPhoto: photo }
      }));
      closeCompletionCamera();
    }, 'image/jpeg', 0.9);
  };

  const startCompletionVideoRecording = () => {
    const requestId = completionCameraRequestId;
    if (!requestId || !completionCameraStream || completionRecorderRef.current) return;

    const Recorder = window.MediaRecorder;
    const mimeType = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      .find(type => Recorder.isTypeSupported?.(type));
    if (!mimeType) {
      setCompletionCameraError('Video recording is not supported by this browser. Use the upload option instead.');
      return;
    }

    let recorder;
    try {
      recorder = new Recorder(completionCameraStream, { mimeType });
    } catch (error) {
      console.error('Unable to start completion video recording:', error);
      setCompletionCameraError('Video recording could not start. Please try again.');
      return;
    }

    const cameraSession = completionCameraSessionRef.current;
    const session = { recorder, cancelled: false, chunks: [], totalSize: 0 };
    completionRecorderRef.current = session;
    setCompletionCameraError('');
    recorder.ondataavailable = event => {
      if (session.cancelled || !event.data.size) return;
      session.chunks.push(event.data);
      session.totalSize += event.data.size;
      if (session.totalSize > MAX_MEDIA_SIZE && recorder.state === 'recording') recorder.stop();
    };
    recorder.onerror = event => {
      console.error('Completion video recording failed:', event.error);
      session.cancelled = true;
      setCompletionCameraError('Video recording failed. Please try again.');
      if (recorder.state === 'recording') recorder.stop();
    };
    recorder.onstop = () => {
      setIsRecordingCompletionVideo(false);
      if (completionRecorderRef.current === session) completionRecorderRef.current = null;
      if (session.cancelled || completionCameraSessionRef.current !== cameraSession) return;

      const blob = new Blob(session.chunks, { type: recorder.mimeType || mimeType });
      session.chunks = [];
      if (blob.size > MAX_MEDIA_SIZE) {
        setCompletionCameraError('Recorded video exceeded 20 MB. Record a shorter clip and try again.');
        return;
      }
      if (!blob.size) {
        setCompletionCameraError('No video was recorded. Please try again.');
        return;
      }

      const type = blob.type.toLowerCase().split(';')[0];
      if (type !== 'video/mp4' && type !== 'video/webm') {
        setCompletionCameraError('This browser produced an unsupported video format. Try a different browser.');
        return;
      }
      const extension = type === 'video/mp4' ? 'mp4' : 'webm';
      const filePrefix = requestId === 'report' ? 'complaint' : 'completion';
      const video = new File([blob], `${filePrefix}-${Date.now()}.${extension}`, { type });
      if (requestId === 'report') {
        setFormData(previous => ({ ...previous, video }));
      } else {
        setCompletionData(previous => ({
          ...previous,
          [requestId]: { ...(previous[requestId] || {}), completionVideo: video }
        }));
      }
      closeCompletionCamera();
    };

    try {
      recorder.start(1000);
      setIsRecordingCompletionVideo(true);
    } catch (error) {
      session.cancelled = true;
      completionRecorderRef.current = null;
      console.error('Unable to start completion video recording:', error);
      setCompletionCameraError('Video recording could not start. Please try again.');
    }
  };

  const stopCompletionVideoRecording = () => {
    const session = completionRecorderRef.current;
    if (session?.recorder.state === 'recording') session.recorder.stop();
  };

  useEffect(() => {
    if (
      completionCameraRequestId &&
      (completionCameraRequestId === 'report'
        ? activeTab !== 'report'
        : activeTab !== 'electrician-in-progress')
    ) {
      closeCompletionCamera();
    }
  }, [activeTab, completionCameraRequestId, closeCompletionCamera]);

  const updateStatus = async (id, status, isCompletion = false, assignedName = null, assignedMobile = null) => {
    if (updatingRequests[id]) return;
    const data = isCompletion ? new FormData() : {
      status,
      ...(assignedName ? { assignedName } : {}),
      ...(assignedMobile ? { assignedMobile } : {})
    };

    if (isCompletion) {
      const itemComp = completionData[id] || {};
      data.append('status', status);
      if (itemComp.remarks) data.append('remarks', itemComp.remarks);
      if (itemComp.completionPhoto) data.append('completionPhoto', itemComp.completionPhoto);
      if (itemComp.completionVideo) data.append('completionVideo', itemComp.completionVideo);
    }

    setUpdatingRequests(previous => ({ ...previous, [id]: true }));
    try {
      const requestUrl = isCompletion
        ? `${API_BASE_URL}/api/requests/${id}/completion`
        : `${API_BASE_URL}/api/requests/${id}`;
      const res = await fetch(requestUrl, {
        method: isCompletion ? 'POST' : 'PATCH',
        headers: isCompletion ? undefined : { 'Content-Type': 'application/json' },
        body: isCompletion ? data : JSON.stringify(data)
      });
      const responseBody = await res.text();
      let result = null;
      try {
        result = responseBody ? JSON.parse(responseBody) : null;
      } catch {}
      if (!res.ok || !result?.success || !result?.data) {
        window.alert(result?.error || 'Could not update request.');
        return;
      }
      setRequests(previous => previous.map(request => request._id === id ? result.data : request));
      await fetchData();
      if (isCompletion) {
        setCompletionData(previous => {
          const next = { ...previous };
          delete next[id];
          return next;
        });
        window.alert('Completed successfully.');
      }
    } catch (err) {
      window.alert(err.message || 'Could not reach server.');
    } finally {
      setUpdatingRequests(previous => ({ ...previous, [id]: false }));
    }
  };

  const handleClearDatabase = async () => {
    if (!window.confirm('WARNING: Delete ALL requests permanently?')) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/db/clear-requests`, { method: 'DELETE' });
      const result = await res.json();
      if (result.success) {
        alert(result.message);
        await fetchData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleExportBackup = async () => {
    if (!backupKey.trim()) {
      setBackupStatus('Enter the server backup key first.');
      return;
    }

    setIsHandlingBackup(true);
    setBackupStatus('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/db/backup`, {
        headers: { 'x-backup-key': backupKey }
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || 'Could not export the database backup.');
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const disposition = response.headers.get('Content-Disposition') || '';
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] || 'hostel-maintenance-backup.json';
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setBackupStatus('Backup downloaded to your browser’s downloads folder.');
    } catch (error) {
      setBackupStatus(error.message || 'Could not reach the server.');
    } finally {
      setIsHandlingBackup(false);
    }
  };

  const handleCopyBackupKey = async () => {
    if (!backupKey) {
      setBackupStatus('Enter the server backup key first.');
      return;
    }
    if (!navigator.clipboard?.writeText) {
      setBackupStatus('Clipboard access is unavailable. Check browser permissions and use HTTPS.');
      return;
    }

    try {
      await navigator.clipboard.writeText(backupKey);
      setBackupStatus('Backup key copied to clipboard.');
    } catch (error) {
      console.error('Unable to copy the backup key:', error);
      setBackupStatus('Could not copy the backup key. Check browser clipboard permissions.');
    }
  };

  const handleLoadMonthlyBackups = async () => {
    if (!backupKey.trim()) {
      setBackupStatus('Enter the server backup key first.');
      return;
    }

    setIsHandlingBackup(true);
    setBackupStatus('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/db/backup/monthly`, {
        headers: { 'x-backup-key': backupKey }
      });
      const result = await readApiJson(response, 'Could not load monthly backups');
      if (!response.ok || !result?.success || !Array.isArray(result.backups)) {
        throw new Error(result?.error || 'Could not load monthly backups.');
      }
      setMonthlyBackups(result.backups);
      setBackupStatus('Monthly local backups loaded.');
    } catch (error) {
      setBackupStatus(error.message || 'Could not load monthly backups.');
    } finally {
      setIsHandlingBackup(false);
    }
  };

  const handleCreateMonthlyBackups = async () => {
    if (!backupKey.trim()) {
      setBackupStatus('Enter the server backup key first.');
      return;
    }

    setIsHandlingBackup(true);
    setBackupStatus('');
    try {
      const response = await fetch(`${API_BASE_URL}/api/db/backup/monthly/create`, {
        method: 'POST',
        headers: { 'x-backup-key': backupKey }
      });
      const result = await readApiJson(response, 'Could not create monthly backups');
      if (!response.ok || !result?.success || !Array.isArray(result.backups)) {
        throw new Error(result?.error || 'Could not create monthly backups.');
      }
      setMonthlyBackups(result.backups);
      setBackupStatus(result.message || 'Current-month School and Hostel backups are ready on the server disk.');
    } catch (error) {
      setBackupStatus(error.message || 'Could not create monthly backups.');
    } finally {
      setIsHandlingBackup(false);
    }
  };

  const handleDownloadMonthlyBackup = async backup => {
    if (!backupKey.trim()) {
      setBackupStatus('Enter the server backup key first.');
      return;
    }

    setIsHandlingBackup(true);
    setBackupStatus('');
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/db/backup/monthly/${encodeURIComponent(backup.categoryGroup)}/${encodeURIComponent(backup.month)}`,
        { headers: { 'x-backup-key': backupKey } }
      );
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || 'Could not download the selected monthly backup.');
      }

      const objectUrl = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = backup.filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setBackupStatus(`${backup.categoryGroup} backup for ${backup.month} downloaded.`);
    } catch (error) {
      setBackupStatus(error.message || 'Could not download the selected monthly backup.');
    } finally {
      setIsHandlingBackup(false);
    }
  };

  const handleRestoreMonthlyBackup = async backup => {
    if (!backupKey.trim()) {
      setBackupStatus('Enter the server backup key first.');
      return;
    }
    const confirmed = window.confirm(
      `Restore the ${backup.categoryGroup} backup for ${backup.month}? This replaces only ${backup.categoryGroup} requests. The other category and shared admin data will remain unchanged.`
    );
    if (!confirmed) return;

    setIsHandlingBackup(true);
    setBackupStatus('');
    try {
      const response = await fetch(
        `${API_BASE_URL}/api/db/backup/monthly/${encodeURIComponent(backup.categoryGroup)}/${encodeURIComponent(backup.month)}/restore`,
        {
          method: 'POST',
          headers: { 'x-backup-key': backupKey }
        }
      );
      const result = await readApiJson(response, 'Could not restore the selected monthly backup');
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || 'Could not restore the selected monthly backup.');
      }

      setBackupStatus(result.message || `${backup.categoryGroup} backup restored successfully.`);
      await fetchData();
    } catch (error) {
      setBackupStatus(error.message || 'Could not restore the selected monthly backup.');
    } finally {
      setIsHandlingBackup(false);
    }
  };

  const handleRestoreBackup = async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!backupKey.trim()) {
      setBackupStatus('Enter the server backup key first.');
      return;
    }
    if (!window.confirm('Restore this backup? This permanently replaces all requests, team members, and push subscriptions currently in the database.')) {
      return;
    }

    setIsHandlingBackup(true);
    setBackupStatus('');
    try {
      const backup = JSON.parse(await file.text());
      const response = await fetch(`${API_BASE_URL}/api/db/backup/restore`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-backup-key': backupKey
        },
        body: JSON.stringify(backup)
      });
      const result = await readApiJson(response, 'Could not restore this backup');
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || 'Could not restore this backup.');
      }

      setBackupStatus(result.message);
      await fetchData();
    } catch (error) {
      setBackupStatus(error.message || 'Could not restore this backup.');
    } finally {
      setIsHandlingBackup(false);
    }
  };

  const handleDeleteCompletedRequests = async () => {
    const matchingCount = requests.filter(request =>
      request.status === 'Completed' &&
      (completedDeleteCategory === 'Completed' ||
        (getRequestCategoryGroup(request) === completedDeleteCategoryGroup &&
          (completedDeleteCategory === 'All' || request.category === completedDeleteCategory)))
    ).length;
    if (matchingCount === 0) {
      window.alert('There are no completed complaints in this category.');
      return;
    }

    const categoryDescription = completedDeleteCategory === 'Completed'
      ? 'all categories'
      : completedDeleteCategory === 'All'
        ? `${completedDeleteCategoryGroup} categories`
        : completedDeleteCategory;
    if (!window.confirm(`Permanently delete ${matchingCount} completed complaint(s) from ${categoryDescription}?`)) return;

    setIsDeletingCompleted(true);
    try {
      const query = completedDeleteCategory === 'Completed'
        ? ''
        : `?categoryGroup=${encodeURIComponent(completedDeleteCategoryGroup)}&category=${encodeURIComponent(completedDeleteCategory)}`;
      const response = await fetch(`${API_BASE_URL}/api/requests/status/Completed${query}`, { method: 'DELETE' });
      const result = await response.json();
      if (!response.ok || !result?.success) {
        throw new Error(result?.error || 'Could not delete completed complaints.');
      }

      window.alert(result.message);
      await fetchData();
    } catch (error) {
      window.alert(error.message || 'Could not reach the server.');
    } finally {
      setIsDeletingCompleted(false);
    }
  };

  const getUrgencyBadge = (level) => {
    let bg = '#6c757d';
    if (level === 'Urgent') bg = '#dc3545';
    else if (level === 'High') bg = '#fd7e14';
    else if (level === 'Medium') bg = '#ffc107';
    return <span style={{ padding: '2px 6px', borderRadius: '4px', background: bg, color: level === 'Medium' ? '#000' : '#fff', fontSize: '12px', fontWeight: 'bold' }}>{level || 'Medium'}</span>;
  };

  const getPhotoUrl = (photo) => {
    if (!photo) return null;
    const base = /^https?:\/\//i.test(photo)
      ? photo
      : `${API_BASE_URL}/${String(photo).replace(/^\/+/, '')}`;
    const filePath = base.split('?')[0];
    const cacheBuster = filePath.split('/').pop().split('.')[0];
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}v=${encodeURIComponent(cacheBuster)}`;
  };

  const getVideoUrl = (video) => {
    if (!video) return null;
    return video.startsWith('http') ? video : `${API_BASE_URL}${video}`;
  };

  const renderVideo = (label, video, title) => {
    const videoUrl = getVideoUrl(video);
    if (!videoUrl) return null;
    return (
      <div key={label} style={{ minWidth: 0, width: '100%', maxWidth: '480px' }}>
        <div style={{ fontWeight: 'bold', marginBottom: '4px' }}>{label}</div>
        <video controls playsInline preload="none" aria-label={title} style={{ display: 'block', width: '100%', maxHeight: '280px', borderRadius: '4px', background: '#000' }}>
          <source src={videoUrl} />
          Your browser does not support video playback.
        </video>
      </div>
    );
  };

  const renderPhoto = (label, photo, alt, showLabel = true) => {
    const photoUrl = getPhotoUrl(photo);
    return (
      <div style={{ minWidth: 0, width: 'fit-content', maxWidth: '320px' }}>
        {showLabel && <div style={{ fontWeight: 'bold', marginBottom: '4px' }}>{label}</div>}
        {photoUrl ? (
          <a href={photoUrl} target="_blank" rel="noreferrer" style={{ display: 'block', textDecoration: 'none' }}>
            <div style={{ border: '4px solid #0056b3', borderRadius: '8px', padding: '6px', background: '#ffffff', display: 'inline-block', boxShadow: '0 4px 8px rgba(0,0,0,0.15)' }}>
              <img src={photoUrl} alt={alt} loading="lazy" decoding="async" style={{ display: 'block', width: 'auto', height: 'auto', maxWidth: '100%', maxHeight: '160px', objectFit: 'contain' }} />
            </div>
          </a>
        ) : (
          <span style={{ color: '#666' }}>Photo not available</span>
        )}
      </div>
    );
  };

  const renderRequestDetails = (req, includeComplaintPhoto = true) => (
    <div>
      <p style={{ margin: '3px 0' }}>Loc: {req.location}</p>
      <p style={{ margin: '3px 0' }}>Problem: {req.problemDescription}</p>
      <p style={{ margin: '3px 0' }}>Reported by: {req.reportedByName || 'N/A'}</p>
      <p style={{ margin: '3px 0' }}>Mobile: {req.reportedByMobile || 'N/A'}</p>
      <p style={{ margin: '3px 0' }}>Reported at: {formatDMYDate(req.reportedAt)}</p>
      {(req.assignedName || req.assignedMobile) && (
        <>
          <p style={{ margin: '3px 0' }}>Assigned to: {req.assignedName || 'N/A'}</p>
          <p style={{ margin: '3px 0' }}>Technician mobile: {req.assignedMobile || 'N/A'}</p>
        </>
      )}
      {includeComplaintPhoto && req.photo && (
        <div style={{ margin: '8px 0' }}>
          {renderPhoto('Complaint Photo', req.photo, `Complaint photo for ${req.requestId}`)}
        </div>
      )}
    </div>
  );

  const completedJobs = requests.filter(r => r.status === 'Completed');
  const filteredCompletedJobs = completedJobs.filter(request =>
    getRequestCategoryGroup(request) === completedFilterGroup &&
    (completedFilterCategory === 'All' || request.category === completedFilterCategory)
  );
  const newComplaintCategoryRequests = requests.filter(request =>
    getRequestCategoryGroup(request) === newComplaintsFilterGroup &&
    (newComplaintsFilterCategory === 'All' || request.category === newComplaintsFilterCategory)
  );
  const pendingNewComplaintJobs = newComplaintCategoryRequests.filter(r => r.status === 'New');
  const acceptedComplaintJobs = newComplaintCategoryRequests.filter(r => r.status === 'Accepted');
  const newComplaintJobs = newComplaintCategoryRequests.filter(r => r.status === 'New' || r.status === 'Accepted');
  const complaintHistoryJobs = newComplaintCategoryRequests.filter(r => r.status === 'In Progress' || r.status === 'Completed');
  const complaintsWithPhoto = newComplaintCategoryRequests.filter(r => Boolean(r.photo));
  const newComplaintsWithPhoto = pendingNewComplaintJobs.filter(r => Boolean(r.photo));
  const workInProgressJobs = requests.filter(r => r.status === 'Accepted' || r.status === 'In Progress');
  const filteredWorkInProgressJobs = workInProgressJobs.filter(request =>
    getRequestCategoryGroup(request) === workInProgressFilterGroup &&
    (workInProgressFilterCategory === 'All' || request.category === workInProgressFilterCategory)
  );

  if (!isLoggedIn) {
    return (
      <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', boxSizing: 'border-box', background: '#f3f4f6', fontFamily: 'Arial, sans-serif' }}>
        <section style={{ width: '100%', maxWidth: '460px', padding: '28px', boxSizing: 'border-box', borderRadius: '10px', background: 'rgba(255, 255, 255, 0.95)', boxShadow: '0 4px 16px rgba(0, 0, 0, 0.2)' }}>
          <header style={{ marginBottom: '24px', textAlign: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '12px' }}>
              <img src="/school-logo-left.png" alt="Logo Left" style={{ width: '45px', height: '45px', objectFit: 'contain', flexShrink: 0 }} />
              <div style={{ textAlign: 'center', flex: 1, minWidth: 0 }}>
                <h1 style={{ margin: '0 0 4px 0', color: '#1e40af', fontSize: '14px', fontWeight: 'bold', whiteSpace: 'normal', lineHeight: 1.2 }}>Montessori Indus<br />Residential School</h1>
                <p style={{ margin: 0, color: '#333', fontSize: '7px', fontWeight: 'bold' }}>Indus 360 – Maintenance System</p>
              </div>
              <img src="/school-logo-right.jpg" alt="Logo Right" style={{ width: '45px', height: '45px', objectFit: 'contain', flexShrink: 0 }} />
            </div>
          </header>
          <form onSubmit={handleLoginSubmit} onFocusCapture={warmApi}>
            <label htmlFor="login-username" style={{ display: 'block', marginBottom: '6px', fontWeight: 'bold', fontSize: '12px' }}>Username</label>
            <input id="login-username" name="username" type="text" autoComplete="username" required value={loginData.username} onChange={event => setLoginData({ ...loginData, username: event.target.value })} style={loginInputStyle} />
            <label htmlFor="login-password" style={{ display: 'block', margin: '14px 0 6px', fontWeight: 'bold', fontSize: '12px' }}>Password</label>
            <input id="login-password" name="password" type="password" autoComplete="current-password" required value={loginData.password} onChange={event => setLoginData({ ...loginData, password: event.target.value })} style={loginInputStyle} />
            {loginError && <p role="alert" style={{ margin: '12px 0 0', color: '#b91c1c', fontSize: '13px', textAlign: 'center' }}>{loginError}</p>}
            <button type="submit" style={{ width: '100%', marginTop: '20px', padding: '12px', border: 0, borderRadius: '5px', background: '#1d4ed8', color: '#fff', fontSize: '15px', fontWeight: 'bold', cursor: 'pointer' }}>Log in</button>
          </form>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell" style={{ fontFamily: 'Arial, sans-serif', background: '#f4f6f9', minHeight: '100vh', width: '100%', maxWidth: '100vw', margin: 0, padding: 0, boxSizing: 'border-box', overflowX: 'hidden' }}>
      
      {/* Top Header Matching Reference Design */}
      <header className="app-header">
        <div className="app-header-content">
          <div className="app-header-side app-header-side-left">
            <img className="app-header-logo" src="/school-logo-left.png" alt="First Among Equals school logo" />
          </div>
          <div className="app-header-copy">
            <h2>Montessori Indus<br />Residential School</h2>
            <p>Indus 360 – Maintenance Management System</p>
          </div>
          <div className="app-header-side app-header-side-right">
            <img className="app-header-logo" src="/school-logo-right.jpg" alt="Montessori Golden Jubilee logo" />
          </div>
        </div>
      </header>

      {/* Main Content Body */}
      <div className="app-main" style={{ padding: '8px', width: '100%', maxWidth: '600px', boxSizing: 'border-box' }}>
        
        {/* ADMIN DASHBOARD HUB */}
        {activeTab === 'admin-dashboard' && (userRole === 'admin' || userRole === 'user') && (
          <div className="dashboard-overview">
            
            <img className="dashboard-footer-image" src="/dashboard-school.jpg" alt="Montessori Indus Residential School campus" />

            {/* Top Bar Info & Live IST Clock */}
            <div className="dashboard-topbar">
              <div style={{ position: 'relative', width: 'min(260px, 45vw)', height: '48px', flexShrink: 0 }}>
                <button
                  type="button"
                  onClick={handleEnableNotifications}
                  disabled={isEnablingPush}
                  style={{ position: 'absolute', top: '50%', left: 0, transform: 'translateY(-50%)', background: '#dbeafe', color: '#1e3a8a', border: 'none', padding: '3px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: '700', cursor: isEnablingPush ? 'wait' : 'pointer', marginBottom: 0, whiteSpace: 'nowrap' }}
                >
                  {isEnablingPush ? 'Enabling...' : 'Enable phone notifications'}
                </button>
                <span
                  role="status"
                  title={pushStatus || undefined}
                  style={{ position: 'absolute', top: 'calc(50% + 10px)', left: 0, width: '100%', height: '24px', color: '#fff', fontSize: '10px', lineHeight: '12px', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden', visibility: pushStatus ? 'visible' : 'hidden' }}
                >
                  {pushStatus || ' '}
                </span>
              </div>
              {currentTime && (
                <div style={{ marginLeft: 'auto', fontSize: '11px', color: '#1e3a8a', background: '#dbeafe', padding: '3px 8px', borderRadius: '6px', display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  <span>🕒</span> IST: {currentTime}
                </div>
              )}
            </div>

            {/* 2-Column Grid Cards */}
            <div className="dashboard-grid">
              
              {/* Report a Problem */}
              <button onClick={() => setActiveTab('report')} className="dashboard-card dashboard-card-solid dashboard-card-solid-green">
                <div className="dashboard-card-content">
                  <div className="dashboard-card-icon">➕</div>
                  <div className="dashboard-card-copy">
                    <h4 className="dashboard-card-title">Report a Problem</h4>
                    <p className="dashboard-card-subtitle">New Complaint</p>
                  </div>
                </div>
                <div className="dashboard-card-arrow">›</div>
              </button>

              {/* New Complaints */}
              <button onClick={() => setActiveTab('new-complaint-view')} className="dashboard-card dashboard-card-solid dashboard-card-solid-purple">
                <div className="dashboard-card-content">
                  <div className="dashboard-card-icon">📥</div>
                  <div className="dashboard-card-copy">
                    <h4 className="dashboard-card-title">New Complaints</h4>
                    <p className="dashboard-card-subtitle">Awaiting Action</p>
                  </div>
                </div>
                <div className="dashboard-card-arrow">›</div>
                {stats.new > 0 && <span className="dashboard-badge">{stats.new}</span>}
              </button>

              {/* Work in Progress */}
              <button onClick={() => setActiveTab('electrician-in-progress')} className="dashboard-card dashboard-card-solid dashboard-card-solid-purple">
                <div className="dashboard-card-content">
                  <div className="dashboard-card-icon">🔧</div>
                  <div className="dashboard-card-copy">
                    <h4 className="dashboard-card-title">Work in Progress</h4>
                    <p className="dashboard-card-subtitle">Active Work</p>
                  </div>
                </div>
                <div className="dashboard-card-arrow">›</div>
              </button>

              {/* Completed */}
              <button onClick={() => setActiveTab('completed-status')} className="dashboard-card dashboard-card-solid dashboard-card-solid-green">
                <div className="dashboard-card-content">
                  <div className="dashboard-card-icon">✅</div>
                  <div className="dashboard-card-copy">
                    <h4 className="dashboard-card-title">Completed</h4>
                    <p className="dashboard-card-subtitle">Finished Work</p>
                  </div>
                </div>
                <div className="dashboard-card-arrow">›</div>
              </button>

              {/* Admin Settings (Full Width Span) */}
              <button
                type="button"
                onClick={() => setActiveTab('db-management')}
                className="dashboard-card dashboard-card-full dashboard-card-admin"
                disabled={userRole !== 'admin'}
                aria-label={userRole === 'admin' ? 'Admin Settings' : 'Admin Settings (unavailable to staff)'}
                style={userRole !== 'admin' ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
              >
                <div className="dashboard-card-content">
                  <div className="dashboard-card-icon">⚙️</div>
                  <div className="dashboard-card-copy">
                    <h4 className="dashboard-card-title" style={{ margin: 0 }}>Admin Settings</h4>
                    <p className="dashboard-card-subtitle">Manage Staff, Categories & More</p>
                  </div>
                </div>
                <div className="dashboard-card-arrow">›</div>
              </button>

            </div>

            {/* Quick Stats Summary Bar */}
            <div className="dashboard-quick-stats">
              <div className="dashboard-quick-stats-title">
                📈 Quick Stats
              </div>
              <div className="quick-stats-row">
                <div className="quick-stat-box">
                  <div className="quick-stat-label"><span>🕒</span> New</div>
                  <div className="quick-stat-value" style={{ color: '#d97706' }}>{stats.new}</div>
                </div>
                <div className="quick-stat-box">
                  <div className="quick-stat-label"><span>📥</span> Accepted</div>
                  <div className="quick-stat-value" style={{ color: '#084298' }}>{stats.accepted}</div>
                </div>
                <div className="quick-stat-box">
                  <div className="quick-stat-label"><span>✅</span> Completed</div>
                  <div className="quick-stat-value" style={{ color: '#0f766e' }}>{completedJobs.length}</div>
                </div>
                <div className="quick-stat-box">
                  <div className="quick-stat-label"><span>📋</span> Total</div>
                  <div className="quick-stat-value">{requests.length}</div>
                </div>
              </div>
            </div>

            {/* Footer Banner */}
            <div className="dashboard-announcement">
              <div className="dashboard-announcement-copy">
                📢 Keep the School & Hostel in good condition!<br />Report issues for quick resolution.
              </div>
              <img className="dashboard-announcement-logo" src="/dashboard-maintenance.png?v=1" alt="Maintenance worker" />
            </div>

            {/* Logout Button matching Reference Bottom Bar */}
            <div className="dashboard-logout">
              <button type="button" onClick={() => { setIsLoggedIn(false); setUserRole(''); setLoginData({ username: '', password: '' }); setBackupKey(''); setBackupStatus(''); setActiveTab('admin-dashboard'); }}>
                Logout
              </button>
            </div>

          </div>
        )}

        {/* REPORT TAB */}
        {activeTab === 'report' && (
          <div style={{ background: 'white', padding: '12px', borderRadius: '8px', border: '1px solid #ddd' }}>
            <button onClick={() => setActiveTab('admin-dashboard')} className="dashboard-back-button">← Back to Dashboard</button>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '15px' }}>Report Issue</h3>
            <form onSubmit={handleReportSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '14px' }}>
              <div>
                <span style={{ fontWeight: 'bold' }}>School or Hostel</span>
                <CategoryGroupButtons
                  selectedGroup={formData.categoryGroup}
                  ariaLabel="Choose School or Hostel"
                  onSelect={group => setFormData({ ...formData, categoryGroup: group, category: '' })}
                />
              </div>
              <div>
                <label style={{ fontWeight: 'bold' }}>Category</label>
                <select
                  value={formData.category}
                  onChange={event => setFormData({ ...formData, category: event.target.value })}
                  style={inputStyle}
                  required
                >
                  <option value="">Select a category</option>
                  {formData.categoryGroup === 'Hostel' ? (
                    HOSTEL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)
                  ) : (
                    SCHOOL_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)
                  )}
                </select>
              </div>
              <div>
                <label style={{ fontWeight: 'bold' }}>Urgency</label>
                <select value={formData.urgencyLevel} onChange={e => setFormData({...formData, urgencyLevel: e.target.value})} style={inputStyle}>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </div>
              <div>
                <label style={{ fontWeight: 'bold' }}>Name</label>
                <input type="text" value={formData.reportedByName} onChange={e => setFormData({...formData, reportedByName: e.target.value})} required style={inputStyle} />
              </div>
              <div>
                <label style={{ fontWeight: 'bold' }}>Mobile</label>
                <input type="tel" value={formData.reportedByMobile} onChange={e => setFormData({...formData, reportedByMobile: e.target.value})} required style={inputStyle} />
              </div>
              <div>
                <label style={{ fontWeight: 'bold' }}>Date & Time</label>
                <input type="datetime-local" value={formData.reportedAt} onChange={e => setFormData({...formData, reportedAt: e.target.value})} required style={inputStyle} />
              </div>
              <div>
                <label style={{ fontWeight: 'bold' }}>Location / Room</label>
                <input type="text" value={formData.location} onChange={e => setFormData({...formData, location: e.target.value})} required style={inputStyle} />
              </div>
              <div>
                <label style={{ fontWeight: 'bold' }}>Description (Optional)</label>
                <textarea value={formData.problemDescription} onChange={e => setFormData({...formData, problemDescription: e.target.value})} style={{...inputStyle, height: '50px'}} />
              </div>
              <div>
                <label style={{ fontWeight: 'bold' }}>Photo (Optional)</label>
                <button
                  type="button"
                  onClick={startReportCamera}
                  style={{ width: '100%', padding: '7px', marginTop: '6px', background: '#198754', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: 'pointer' }}
                >
                  Take Photo with Camera
                </button>
                {formData.photo && (
                  <p style={{ margin: '2px 0 6px', color: '#198754', fontSize: '12px', fontWeight: 'bold' }}>
                    ✓ Photo attached: {formData.photo.name}
                  </p>
                )}
                {cameraError && <p role="alert" style={{ margin: '4px 0 0', color: '#b02a37', fontSize: '12px' }}>{cameraError}</p>}
              </div>
              <div>
                <label htmlFor="report-video-input" style={{ fontWeight: 'bold' }}>Video (Optional)</label>
                <button
                  type="button"
                  onClick={() => startCompletionCamera('report', 'video')}
                  disabled={Boolean(completionCameraRequestId && completionCameraRequestId !== 'report')}
                  style={{ width: '100%', padding: '7px', marginTop: '6px', background: '#198754', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: completionCameraRequestId && completionCameraRequestId !== 'report' ? 'not-allowed' : 'pointer' }}
                >
                  Record Video with Camera
                </button>
                {completionCameraRequestId === 'report' && !completionCameraStream && completionCameraError && (
                  <p role="alert" style={{ margin: '4px 0 0', color: '#b02a37', fontSize: '12px' }}>{completionCameraError}</p>
                )}
                <input
                  id="report-video-input"
                  ref={reportVideoInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  capture="environment"
                  onChange={handleReportVideoChange}
                  style={{ ...inputStyle, marginTop: '6px' }}
                />
                <p style={{ margin: '3px 0', color: '#6c757d', fontSize: '12px' }}>
                  You can attach a video, record one with your device, or submit a photo and video together. MP4, WebM, or MOV; max 20 MB.
                </p>
                {formData.video && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <p style={{ margin: '2px 0 6px', color: '#198754', fontSize: '12px', fontWeight: 'bold', overflowWrap: 'anywhere' }}>
                      ✓ Video attached: {formData.video.name}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setFormData(previous => ({ ...previous, video: null }));
                        setReportError('');
                        if (reportVideoInputRef.current) reportVideoInputRef.current.value = '';
                      }}
                      style={{ padding: '4px 8px', background: '#6c757d', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer' }}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>
              {reportError && <p role="alert" style={{ margin: '4px 0 0', color: '#b02a37', fontSize: '14px' }}>{reportError}</p>}
              <button type="submit" disabled={isSubmittingReport || !formData.category} aria-busy={isSubmittingReport} style={{ padding: '10px', background: isSubmittingReport || !formData.category ? '#6c757d' : '#0d6efd', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', marginTop: '6px', cursor: isSubmittingReport ? 'wait' : 'pointer' }}>
                {isSubmittingReport ? 'Submitting...' : 'Submit'}
              </button>
            </form>
            {cameraStream && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Take complaint photo"
                style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0, 0, 0, 0.85)', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: '16px', boxSizing: 'border-box' }}
              >
                <video
                  ref={cameraVideoRef}
                  autoPlay
                  muted
                  playsInline
                  aria-label="Live camera preview"
                  style={{ width: '100%', maxWidth: '640px', maxHeight: '70vh', objectFit: 'contain', background: '#111', borderRadius: '8px' }}
                />
                {cameraError && <p role="alert" style={{ color: 'white', textAlign: 'center' }}>{cameraError}</p>}
                <div style={{ display: 'flex', gap: '10px', marginTop: '14px', width: '100%', maxWidth: '640px' }}>
                  <button
                    type="button"
                    onClick={captureReportPhoto}
                    style={{ flex: 1, padding: '12px', background: '#198754', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    Capture Photo
                  </button>
                  <button
                    type="button"
                    onClick={closeReportCamera}
                    style={{ flex: 1, padding: '12px', background: '#dc3545', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {completionCameraRequestId === 'report' && completionCameraStream && (
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="report-video-camera-title"
                style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0, 0, 0, 0.88)', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: '16px', boxSizing: 'border-box' }}
              >
                <h3 id="report-video-camera-title" style={{ color: 'white', margin: '0 0 12px' }}>Record Complaint Video</h3>
                <video
                  ref={completionCameraVideoRef}
                  autoPlay
                  muted
                  playsInline
                  aria-label="Live video recording preview"
                  style={{ width: '100%', maxWidth: '640px', maxHeight: '65vh', objectFit: 'contain', background: '#111', borderRadius: '8px' }}
                />
                {completionCameraError && <p role="alert" style={{ color: 'white', textAlign: 'center' }}>{completionCameraError}</p>}
                <div role="group" aria-label="Choose camera" style={{ display: 'flex', gap: '8px', marginTop: '12px', width: '100%', maxWidth: '640px' }}>
                  <button
                    type="button"
                    aria-pressed={completionCameraFacingMode === 'environment'}
                    disabled={isRecordingCompletionVideo}
                    onClick={() => switchCompletionCamera('environment')}
                    style={{ flex: 1, padding: '9px', background: completionCameraFacingMode === 'environment' ? '#0d6efd' : '#495057', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: isRecordingCompletionVideo ? 'not-allowed' : 'pointer' }}
                  >
                    Back Camera
                  </button>
                  <button
                    type="button"
                    aria-pressed={completionCameraFacingMode === 'user'}
                    disabled={isRecordingCompletionVideo}
                    onClick={() => switchCompletionCamera('user')}
                    style={{ flex: 1, padding: '9px', background: completionCameraFacingMode === 'user' ? '#0d6efd' : '#495057', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: isRecordingCompletionVideo ? 'not-allowed' : 'pointer' }}
                  >
                    Front Camera
                  </button>
                </div>
                <div style={{ display: 'flex', gap: '10px', marginTop: '14px', width: '100%', maxWidth: '640px' }}>
                  <button
                    type="button"
                    onClick={isRecordingCompletionVideo ? stopCompletionVideoRecording : startCompletionVideoRecording}
                    style={{ flex: 1, padding: '12px', background: isRecordingCompletionVideo ? '#dc3545' : '#198754', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    {isRecordingCompletionVideo ? 'Stop Recording' : 'Start Recording'}
                  </button>
                  <button
                    type="button"
                    onClick={closeCompletionCamera}
                    style={{ flex: 1, padding: '12px', background: '#6c757d', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}
                  >
                    {isRecordingCompletionVideo ? 'Discard and Close' : 'Cancel'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* NEW COMPLAINTS TAB */}
        {activeTab === 'new-complaint-view' && (
          <div>
            <button onClick={() => setActiveTab('admin-dashboard')} className="dashboard-back-button">← Back to Dashboard</button>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '15px' }}>New Complaints</h3>
            <div className="category-group-filter">
              <span>Filter complaints</span>
              <CategoryGroupButtons
                selectedGroup={newComplaintsFilterGroup}
                ariaLabel="Filter new complaints by School or Hostel"
                onSelect={group => {
                  setNewComplaintsFilterGroup(group);
                  setNewComplaintsFilterCategory('All');
                }}
              />
              <label htmlFor="new-complaints-category-filter-select">Category</label>
              <select
                id="new-complaints-category-filter-select"
                value={newComplaintsFilterCategory}
                onChange={event => setNewComplaintsFilterCategory(event.target.value)}
              >
                <option value="All">All {newComplaintsFilterGroup} categories</option>
                {(newComplaintsFilterGroup === 'School' ? SCHOOL_CATEGORIES : HOSTEL_CATEGORIES).map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
            {(requests.length > 0 || (!isLoadingRequests && !requestLoadError)) && (
              <p role="status" style={{ margin: '0 0 10px', padding: '8px', background: '#f4f6f9', borderRadius: '4px', fontSize: '14px' }}>
                New: {pendingNewComplaintJobs.length} · Accepted: {acceptedComplaintJobs.length} · Complaints with photos: {complaintsWithPhoto.length} of {newComplaintCategoryRequests.length} (new with photos: {newComplaintsWithPhoto.length})
              </p>
            )}
            {isLoadingRequests && requests.length === 0 ? (
              <p role="status" style={{ fontSize: '14px' }}>Connecting to the server and loading complaints...</p>
            ) : requestLoadError && requests.length === 0 ? (
              <p role="alert" style={{ fontSize: '14px', color: '#b02a37' }}>Could not load complaints: {requestLoadError}</p>
            ) : newComplaintJobs.length === 0 ? (
              <p style={{ fontSize: '14px' }}>No new or accepted complaints.</p>
            ) : newComplaintJobs.map(req => {
              const tech = selectedTechs[req._id] || { name: '', mobile: '' };
              return (
                <div key={req._id} style={{ background: 'white', padding: '10px', borderRadius: '6px', marginBottom: '8px', border: '1px solid #ddd', fontSize: '14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <strong>{req.requestId} - {req.category}</strong>
                    {getUrgencyBadge(req.urgencyLevel)}
                  </div>
                  {renderRequestDetails(req)}
                  {req.status === 'New' ? (
                    <>
                      <input type="text" placeholder="Tech Name" value={tech.name} onChange={e => setSelectedTechs({...selectedTechs, [req._id]: { ...tech, name: e.target.value }})} style={{...inputStyle, margin: '4px 0'}} />
                      <input type="tel" placeholder="Tech Mobile" value={tech.mobile} onChange={e => setSelectedTechs({...selectedTechs, [req._id]: { ...tech, mobile: e.target.value }})} style={{...inputStyle, marginBottom: '6px'}} />
                      <button
                        type="button"
                        onClick={() => updateStatus(req._id, 'Accepted', false, tech.name, tech.mobile)}
                        disabled={Boolean(updatingRequests[req._id])}
                        style={{ width: '100%', padding: '8px', background: '#dc3545', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: updatingRequests[req._id] ? 'wait' : 'pointer' }}
                      >
                        {updatingRequests[req._id] ? 'Saving...' : 'Accept'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled
                      aria-label={`Complaint ${req.requestId} accepted`}
                      style={{ width: '100%', padding: '8px', background: '#198754', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: 'default' }}
                    >
                      Accepted
                    </button>
                  )}
                </div>
              );
            })}
            {complaintHistoryJobs.length > 0 && (
              <details style={{ marginTop: '10px', padding: '8px', background: '#f4f6f9', borderRadius: '6px' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 'bold', fontSize: '15px' }}>
                  In Progress and Completed Complaints ({complaintHistoryJobs.length})
                </summary>
                <div style={{ marginTop: '8px' }}>
                  {complaintHistoryJobs.map(req => (
                    <div key={req._id} style={{ background: 'white', padding: '10px', borderRadius: '6px', marginBottom: '8px', border: '1px solid #ddd', fontSize: '14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                        <strong>{req.requestId} - {req.category}</strong>
                        <b>{req.status}</b>
                      </div>
                      {renderRequestDetails(req)}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}

        {/* WORK IN PROGRESS TAB */}
        {activeTab === 'electrician-in-progress' && (
          <div>
            <button onClick={() => setActiveTab('admin-dashboard')} className="dashboard-back-button">← Back to Dashboard</button>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '15px' }}>Work in Progress</h3>
            <div className="category-group-filter">
              <span>Filter active work</span>
              <CategoryGroupButtons
                selectedGroup={workInProgressFilterGroup}
                ariaLabel="Filter active work by School or Hostel"
                onSelect={group => {
                  setWorkInProgressFilterGroup(group);
                  setWorkInProgressFilterCategory('All');
                }}
              />
              <label htmlFor="work-in-progress-category-filter">Category</label>
              <select
                id="work-in-progress-category-filter"
                value={workInProgressFilterCategory}
                onChange={event => setWorkInProgressFilterCategory(event.target.value)}
              >
                <option value="All">All {workInProgressFilterGroup} categories</option>
                {(workInProgressFilterGroup === 'School' ? SCHOOL_CATEGORIES : HOSTEL_CATEGORIES).map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
            {filteredWorkInProgressJobs.length === 0 ? (
              <p role={requestLoadError ? 'alert' : 'status'} style={{ fontSize: '14px', color: requestLoadError ? '#b02a37' : '#666' }}>
                {isLoadingRequests ? 'Connecting to the server and loading complaints...' : requestLoadError ? `Could not load complaints: ${requestLoadError}` : 'No active work found.'}
              </p>
            ) : filteredWorkInProgressJobs.map(req => {
              const hasCompletedPhoto = Boolean(completionData[req._id]?.completionPhoto);
              const hasCompletionVideo = Boolean(completionData[req._id]?.completionVideo);
              return (
                <div key={req._id} style={{ background: 'white', padding: '10px', borderRadius: '6px', marginBottom: '8px', border: '1px solid #ddd', fontSize: '14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <strong>{req.requestId} - {req.category}</strong>
                    <span style={{ color: req.status === 'Completed' ? '#198754' : '#b02a37' }}>
                      <b>{req.status === 'Completed' ? 'Completed' : req.status}</b>
                    </span>
                  </div>
                  <p style={{ margin: '3px 0' }}>Reported by: {req.reportedByName || 'N/A'}</p>
                  <p style={{ margin: '3px 0' }}>Taken by: {req.assignedName || 'Not assigned'}</p>
                  {req.photo && (
                    <div style={{ margin: '8px 0' }}>
                      {renderPhoto('Complaint Photo', req.photo, `Complaint photo for ${req.requestId}`)}
                    </div>
                  )}
                  {req.status === 'Accepted' && (
                    <button
                      onClick={() => updateStatus(req._id, 'In Progress')}
                      disabled={Boolean(updatingRequests[req._id])}
                      style={{ width: '100%', padding: '6px', background: '#0dcaf0', border: 'none', borderRadius: '4px', fontWeight: 'bold', marginTop: '6px', cursor: updatingRequests[req._id] ? 'wait' : 'pointer' }}
                    >
                      {updatingRequests[req._id] ? 'Starting…' : 'Start'}
                    </button>
                  )}
                  {req.status === 'In Progress' && (
                    <div style={{ marginTop: '8px', borderTop: '1px solid #eee', paddingTop: '8px' }}>
                      <p style={{ margin: '0 0 6px', color: '#666', fontSize: '12px' }}>
                        Completion photo and video are optional.
                      </p>
                      <button
                        type="button"
                        onClick={() => startCompletionCamera(req._id, 'photo')}
                        disabled={Boolean(completionCameraRequestId && completionCameraRequestId !== req._id)}
                        style={{ width: '100%', padding: '7px', background: '#198754', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: completionCameraRequestId && completionCameraRequestId !== req._id ? 'not-allowed' : 'pointer' }}
                      >
                        Take Completed Work Photo with Camera
                      </button>
                      {hasCompletedPhoto && (
                        <p style={{ margin: '2px 0 6px', color: '#198754', fontSize: '12px', fontWeight: 'bold' }}>
                          ✓ Completed photo attached: {completionData[req._id].completionPhoto.name}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => startCompletionCamera(req._id, 'video')}
                        disabled={Boolean(completionCameraRequestId && completionCameraRequestId !== req._id)}
                        style={{ width: '100%', marginTop: '16px', padding: '7px', background: '#198754', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', cursor: completionCameraRequestId && completionCameraRequestId !== req._id ? 'not-allowed' : 'pointer' }}
                      >
                        Record Completion Video with Camera
                      </button>
                      <p style={{ margin: '0 0 6px', color: '#666', fontSize: '12px' }}>Maximum recorded video size: 20 MB.</p>
                      {hasCompletionVideo && (
                        <p style={{ margin: '2px 0 6px', color: '#198754', fontSize: '12px', fontWeight: 'bold' }}>
                          Completion video attached: {completionData[req._id].completionVideo.name}
                        </p>
                      )}
                      {completionCameraRequestId === req._id && completionCameraError && !completionCameraStream && (
                        <p role="alert" style={{ margin: '6px 0', color: '#b02a37', fontSize: '12px' }}>
                          {completionCameraError}
                          <button
                            type="button"
                            onClick={closeCompletionCamera}
                            style={{ marginLeft: '6px', padding: '2px 5px' }}
                          >
                            Dismiss
                          </button>
                        </p>
                      )}
                      <input type="text" placeholder="Remarks" onChange={e => setCompletionData({...completionData, [req._id]: { ...(completionData[req._id] || {}), remarks: e.target.value }})} style={{...inputStyle, marginBottom: '6px'}} />
                      <button
                        onClick={() => updateStatus(req._id, 'Completed', true)}
                        disabled={Boolean(updatingRequests[req._id])}
                        style={{
                          width: '100%',
                          padding: '8px',
                          background: updatingRequests[req._id] ? '#6c757d' : '#0d6efd',
                          color: 'white',
                          border: 'none',
                          borderRadius: '4px',
                          fontWeight: 'bold',
                          cursor: updatingRequests[req._id] ? 'not-allowed' : 'pointer',
                          opacity: updatingRequests[req._id] ? 0.65 : 1
                        }}
                      >
                        {updatingRequests[req._id]
                          ? 'Saving completion...'
                          : 'Save'}
                      </button>
                    </div>
                  )}
                  {completionCameraRequestId === req._id && completionCameraStream && (
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby={`completion-camera-title-${req._id}`}
                      style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0, 0, 0, 0.88)', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', padding: '16px', boxSizing: 'border-box' }}
                    >
                      <h3 id={`completion-camera-title-${req._id}`} style={{ color: 'white', margin: '0 0 12px' }}>
                        {completionCameraMode === 'photo' ? 'Take Completed Work Photo' : 'Record Completion Video'}
                      </h3>
                      <video
                        ref={completionCameraVideoRef}
                        autoPlay
                        muted
                        playsInline
                        aria-label="Live completion camera preview"
                        style={{ width: '100%', maxWidth: '640px', maxHeight: '65vh', objectFit: 'contain', background: '#111', borderRadius: '8px' }}
                      />
                      {completionCameraError && <p role="alert" style={{ color: 'white', textAlign: 'center' }}>{completionCameraError}</p>}
                      {completionCameraMode === 'video' && (
                        <div role="group" aria-label="Choose camera" style={{ display: 'flex', gap: '8px', marginTop: '12px', width: '100%', maxWidth: '640px' }}>
                          <button
                            type="button"
                            aria-pressed={completionCameraFacingMode === 'environment'}
                            disabled={isRecordingCompletionVideo}
                            onClick={() => switchCompletionCamera('environment')}
                            style={{ flex: 1, padding: '9px', background: completionCameraFacingMode === 'environment' ? '#0d6efd' : '#495057', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: isRecordingCompletionVideo ? 'not-allowed' : 'pointer' }}
                          >
                            Back Camera
                          </button>
                          <button
                            type="button"
                            aria-pressed={completionCameraFacingMode === 'user'}
                            disabled={isRecordingCompletionVideo}
                            onClick={() => switchCompletionCamera('user')}
                            style={{ flex: 1, padding: '9px', background: completionCameraFacingMode === 'user' ? '#0d6efd' : '#495057', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: isRecordingCompletionVideo ? 'not-allowed' : 'pointer' }}
                          >
                            Front Camera
                          </button>
                        </div>
                      )}
                      <div style={{ display: 'flex', gap: '10px', marginTop: '14px', width: '100%', maxWidth: '640px' }}>
                        {completionCameraMode === 'photo' ? (
                          <button
                            type="button"
                            onClick={captureCompletionPhoto}
                            style={{ flex: 1, padding: '12px', background: '#198754', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}
                          >
                            Capture Photo
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={isRecordingCompletionVideo ? stopCompletionVideoRecording : startCompletionVideoRecording}
                            style={{ flex: 1, padding: '12px', background: isRecordingCompletionVideo ? '#dc3545' : '#198754', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}
                          >
                            {isRecordingCompletionVideo ? 'Stop Recording' : 'Start Recording'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={closeCompletionCamera}
                          style={{ flex: 1, padding: '12px', background: '#6c757d', color: 'white', border: 'none', borderRadius: '5px', fontWeight: 'bold', cursor: 'pointer' }}
                        >
                          {isRecordingCompletionVideo ? 'Discard and Close' : 'Cancel'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* COMPLETED TAB */}
        {activeTab === 'completed-status' && (
          <div>
            <button onClick={() => setActiveTab('admin-dashboard')} className="dashboard-back-button">← Back to Dashboard</button>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '15px' }}>Completed Jobs ({filteredCompletedJobs.length})</h3>
            
            <div className="category-group-filter">
              <span>Filter completed jobs</span>
              <CategoryGroupButtons
                selectedGroup={completedFilterGroup}
                ariaLabel="Filter completed jobs by School or Hostel"
                onSelect={group => {
                  setCompletedFilterGroup(group);
                  setCompletedFilterCategory('All');
                }}
              />
              <label htmlFor="completed-category-filter-select">Category</label>
              <select
                id="completed-category-filter-select"
                value={completedFilterCategory}
                onChange={event => setCompletedFilterCategory(event.target.value)}
              >
                <option value="All">All {completedFilterGroup} categories</option>
                {(completedFilterGroup === 'School' ? SCHOOL_CATEGORIES : HOSTEL_CATEGORIES).map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>

            {filteredCompletedJobs.length === 0 ? (
              <p role={requestLoadError ? 'alert' : 'status'} style={{ fontSize: '14px', color: requestLoadError ? '#b02a37' : '#666' }}>
                {isLoadingRequests ? 'Connecting to the server and loading complaints...' : requestLoadError ? `Could not load complaints: ${requestLoadError}` : 'No completed complaints found for this category.'}
              </p>
            ) : filteredCompletedJobs.map(req => (
              <div key={req._id} style={{ background: 'white', padding: '10px', borderRadius: '6px', marginBottom: '8px', border: '1px solid #ddd', fontSize: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{req.requestId} - {req.category}</strong>
                  <b style={{ color: '#198754' }}>Completed</b>
                </div>
                {renderRequestDetails(req, false)}
                <p style={{ margin: '3px 0' }}>Completed by: {req.assignedName || 'N/A'}</p>
                <p style={{ margin: '3px 0' }}>Completed mobile: {req.assignedMobile || 'N/A'}</p>
                <p style={{ margin: '3px 0' }}>Completed at: {formatDMYDate(req.completedAt)}</p>
                {req.remarks && <p style={{ margin: '3px 0' }}>Completion remarks: {req.remarks}</p>}
                
                <div className="completed-photo-grid" style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginTop: '12px' }}>
                  {renderPhoto('Complaint Photo', req.photo, `Complaint photo for ${req.requestId}`)}
                  {renderPhoto('Completed Photo', req.completionPhoto, `Completed work for ${req.requestId}`)}
                </div>
                <section aria-label={`Videos for ${req.requestId}`} style={{ marginTop: '12px' }}>
                  <h4 style={{ margin: '0 0 8px', fontSize: '15px' }}>Videos</h4>
                  {req.completionVideo || req.progressVideo || req.video ? (
                    <div style={{ display: 'grid', gap: '12px' }}>
                      {renderVideo('Completion Video', req.completionVideo, `Completion video for ${req.requestId}`)}
                      {renderVideo('Work in Progress Video', req.progressVideo, `Work in progress video for ${req.requestId}`)}
                      {renderVideo('Request Video', req.video, `Request video for ${req.requestId}`)}
                    </div>
                  ) : (
                    <p style={{ margin: 0, color: '#666' }}>No video is attached to this completed request.</p>
                  )}
                </section>
              </div>
            ))}
          </div>
        )}

        {/* SETTINGS TAB */}
        {activeTab === 'db-management' && userRole === 'admin' && (
          <div style={{ background: 'white', padding: '12px', borderRadius: '8px', border: '1px solid #ddd', fontSize: '14px' }}>
            <button onClick={() => setActiveTab('admin-dashboard')} className="dashboard-back-button">← Back to Dashboard</button>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '15px' }}>Settings</h3>
            <p>Requests: <b>{dbStats.requests}</b></p>
            <section aria-labelledby="database-backup-heading" style={{ marginTop: '16px', padding: '10px', border: '1px solid #b6d4fe', borderRadius: '6px' }}>
              <h4 id="database-backup-heading" style={{ margin: '0 0 8px', fontSize: '15px' }}>Database Backup</h4>
              <label htmlFor="database-backup-key" style={{ display: 'block', marginBottom: '4px' }}>Server backup key</label>
              <input
                id="database-backup-key"
                type={isBackupKeyVisible ? 'text' : 'password'}
                autoComplete="new-password"
                value={backupKey}
                onChange={event => setBackupKey(event.target.value)}
                style={inputStyle}
              />
              <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                <button
                  type="button"
                  onClick={() => setIsBackupKeyVisible(visible => !visible)}
                  aria-pressed={isBackupKeyVisible}
                  style={{ flex: 1, padding: '9px', background: '#495057', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold' }}
                >
                  {isBackupKeyVisible ? 'Hide Key' : 'Show Key'}
                </button>
                <button
                  type="button"
                  onClick={handleCopyBackupKey}
                  disabled={!backupKey}
                  style={{ flex: 1, padding: '9px', background: '#198754', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', opacity: backupKey ? 1 : 0.6 }}
                >
                  Copy Key
                </button>
              </div>
              <p style={{ margin: '6px 0', color: '#555' }}>
                Enter the DB_BACKUP_KEY configured on the server. Keys are not saved in this app. Export downloads JSON records and media links; media files themselves are not included.
              </p>
              <button
                type="button"
                onClick={handleExportBackup}
                disabled={isHandlingBackup}
                style={{ width: '100%', padding: '10px', background: '#0d6efd', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', marginTop: '4px', opacity: isHandlingBackup ? 0.7 : 1 }}
              >
                {isHandlingBackup ? 'Working...' : 'Backup'}
              </button>
              <input
                ref={restoreBackupInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleRestoreBackup}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                onClick={() => {
                  if (!backupKey.trim()) {
                    setBackupStatus('Enter the server backup key first.');
                    return;
                  }
                  restoreBackupInputRef.current?.click();
                }}
                disabled={isHandlingBackup}
                style={{ width: '100%', padding: '10px', background: '#6c757d', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', marginTop: '8px', opacity: isHandlingBackup ? 0.7 : 1 }}
              >
                Restore Backup
              </button>
              {backupStatus && <p role="status" style={{ margin: '8px 0 0', color: backupStatus.includes('successfully') || backupStatus.includes('downloaded') || backupStatus.includes('loaded') || backupStatus.includes('ready') || backupStatus.includes('copied') ? '#198754' : '#b02a37' }}>{backupStatus}</p>}
            </section>
            <section aria-labelledby="monthly-local-backups-heading" style={{ marginTop: '16px', padding: '10px', border: '1px solid #b6d4fe', borderRadius: '6px' }}>
              <h4 id="monthly-local-backups-heading" style={{ margin: '0 0 8px', fontSize: '15px' }}>Monthly School &amp; Hostel Backups</h4>
              <p style={{ margin: '6px 0', color: '#555' }}>
                Automatic monthly backups are saved on the server disk as separate School and Hostel JSON files. On Render, configure a persistent disk and DB_BACKUP_DIRECTORY to keep them after restarts. Download saves a copy to this device.
              </p>
              <button
                type="button"
                onClick={handleCreateMonthlyBackups}
                disabled={isHandlingBackup}
                style={{ width: '100%', padding: '10px', background: '#0d6efd', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', marginTop: '4px', opacity: isHandlingBackup ? 0.7 : 1 }}
              >
                {isHandlingBackup ? 'Working...' : 'Create Current-Month Backups'}
              </button>
              <button
                type="button"
                onClick={handleLoadMonthlyBackups}
                disabled={isHandlingBackup}
                style={{ width: '100%', padding: '10px', background: '#495057', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', marginTop: '8px', opacity: isHandlingBackup ? 0.7 : 1 }}
              >
                Refresh Monthly Backup List
              </button>
              {['School', 'Hostel'].map(categoryGroup => {
                const groupBackups = monthlyBackups.filter(backup => backup.categoryGroup === categoryGroup);
                return (
                  <div key={categoryGroup} style={{ marginTop: '14px' }}>
                    <h5 style={{ margin: '0 0 6px', color: categoryGroup === 'School' ? '#4f46e5' : '#059669' }}>
                      {categoryGroup} Backups
                    </h5>
                    {groupBackups.length === 0 ? (
                      <p style={{ margin: '4px 0', color: '#6c757d' }}>No monthly {categoryGroup.toLowerCase()} backups listed. Create or refresh the list.</p>
                    ) : groupBackups.map(backup => (
                      <div key={`${backup.categoryGroup}-${backup.month}`} style={{ marginTop: '6px', padding: '8px', border: '1px solid #dee2e6', borderRadius: '4px' }}>
                        <strong>{backup.month}</strong>
                        <code style={{ display: 'block', margin: '4px 0 8px', overflowWrap: 'anywhere' }}>{backup.filename}</code>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <button
                            type="button"
                            onClick={() => handleDownloadMonthlyBackup(backup)}
                            disabled={isHandlingBackup}
                            style={{ flex: 1, padding: '8px', background: '#198754', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', opacity: isHandlingBackup ? 0.7 : 1 }}
                          >
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRestoreMonthlyBackup(backup)}
                            disabled={isHandlingBackup}
                            style={{ flex: 1, padding: '8px', background: '#6c757d', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', opacity: isHandlingBackup ? 0.7 : 1 }}
                          >
                            Restore
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </section>
            <section aria-labelledby="delete-completed-heading" style={{ marginTop: '16px', padding: '10px', border: '1px solid #f1aeb5', borderRadius: '6px' }}>
              <h4 id="delete-completed-heading" style={{ margin: '0 0 8px', fontSize: '15px' }}>Delete Completed Complaints</h4>
              <div className="category-group-filter">
                <span>Filter completed complaints</span>
                <CategoryGroupButtons
                  selectedGroup={completedDeleteCategoryGroup}
                  ariaLabel="Filter completed complaints by School or Hostel"
                  onSelect={group => {
                    setCompletedDeleteCategoryGroup(group);
                    setCompletedDeleteCategory('All');
                  }}
                />
                <label htmlFor="delete-completed-category">Category</label>
                <select
                  id="delete-completed-category"
                  value={completedDeleteCategory}
                  onChange={event => setCompletedDeleteCategory(event.target.value)}
                  style={inputStyle}
                >
                  <option value="Completed">Completed (all categories)</option>
                  <option value="All">All {completedDeleteCategoryGroup} categories</option>
                  {(completedDeleteCategoryGroup === 'School' ? SCHOOL_CATEGORIES : HOSTEL_CATEGORIES).map(category => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
              </div>
              <p style={{ margin: '6px 0', color: '#555' }}>
                {requests.filter(request =>
                  request.status === 'Completed' &&
                  (completedDeleteCategory === 'Completed' ||
                    (getRequestCategoryGroup(request) === completedDeleteCategoryGroup &&
                      (completedDeleteCategory === 'All' || request.category === completedDeleteCategory)))
                ).length} completed complaint(s) match this category.
              </p>
              <button
                onClick={handleDeleteCompletedRequests}
                disabled={isDeletingCompleted}
                style={{ width: '100%', padding: '10px', background: '#dc3545', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', marginTop: '4px', opacity: isDeletingCompleted ? 0.7 : 1 }}
              >
                {isDeletingCompleted ? 'Deleting...' : 'Delete Completed Complaints'}
              </button>
            </section>
            <button onClick={handleClearDatabase} style={{ width: '100%', padding: '10px', background: '#dc3545', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold', marginTop: '10px' }}>Clear Database</button>
          </div>
        )}

        {/* SUCCESS SCREEN */}
        {activeTab === 'success-screen' && (
          <div style={{ background: 'white', padding: '15px', borderRadius: '8px', textAlign: 'center', border: '1px solid #ddd' }}>
            <h3 style={{ color: '#198754', margin: '0 0 10px 0', fontSize: '16px' }}>Successfully Submitted!</h3>
            <button onClick={() => setActiveTab(userRole === 'admin' ? 'admin-dashboard' : 'report')} style={{ width: '100%', padding: '10px', background: '#0d6efd', color: 'white', border: 'none', borderRadius: '4px', fontWeight: 'bold' }}>Continue</button>
          </div>
        )}

      </div>
    </div>
  );
}

const inputStyle = {
  width: '100%',
  padding: '8px',
  marginTop: '3px',
  borderRadius: '4px',
  border: '1px solid #ccc',
  boxSizing: 'border-box',
  fontSize: '14px'
};

const loginInputStyle = {
  width: '100%',
  padding: '11px',
  boxSizing: 'border-box',
  border: '1px solid #b8c1cc',
  borderRadius: '5px',
  fontSize: '16px'
};

export default App;
