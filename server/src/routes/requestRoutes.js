const express = require('express');
const router = express.Router();
const requestController = require('../controllers/requestController');
const { requestMediaUpload, completionMediaUpload } = require('../middleware/upload');

// GET all requests & dashboard stats
router.get('/', requestController.getRequests);

// POST create request
router.post('/', requestMediaUpload, requestController.createRequest);

// POST completion media separately from status-only PATCH requests
router.post('/:id/completion', completionMediaUpload, requestController.updateRequestStatus);

// POST a work-in-progress video without completing the request
router.post('/:id/progress-video', completionMediaUpload, requestController.uploadProgressVideo);

// PATCH update status/details
router.patch('/:id', (req, res, next) => {
  if (req.is('application/json')) {
    return requestController.updateRequestStatus(req, res);
  }

  return completionMediaUpload(req, res, next);
});

// DELETE requests with a specific status
router.delete('/status/:status', requestController.deleteRequestsByStatus);

// DELETE clear all requests
router.delete('/clear-requests', requestController.clearAllRequests);

// MUST export router directly, NOT as an object
module.exports = router;