'use client'

import React from 'react'
import { AdminPageLayout } from '@/components/admin-page-layout'
import { Card } from '@/components/ui/card'
import { auth, db } from '@/lib/firebase'
import { collection, query, where, updateDoc, doc, onSnapshot, orderBy, writeBatch } from 'firebase/firestore'
import { CheckCircle, XCircle, Flag, Trash2, Ban, MessageSquare } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { AdminUserCell } from '@/components/admin-user-cell'
import { formatUserPhoneDisplay } from '@/lib/user-profile'
import { BUTTON_PRIMARY, BUTTON_DANGER, FILTER_PILL_ACTIVE, FILTER_PILL_INACTIVE } from '@/lib/admin-design-system'
import { useAdminAudit } from '@/lib/use-admin-audit'

type ModerationTab = 'reports' | 'users' | 'content' | 'community-messages' | 'banned-words'

async function moderationFetch(path: string, init?: RequestInit) {
  const token = await auth.currentUser?.getIdToken()
  if (!token) throw new Error('Sign in as admin to continue')
  const res = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  })
  return res.json()
}

function relativeTime(value: unknown) {
  if (!value) return formatDistanceToNow(new Date(), { addSuffix: true })
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return formatDistanceToNow((value as { toDate: () => Date }).toDate(), { addSuffix: true })
  }
  const parsed = new Date(value as string)
  return formatDistanceToNow(Number.isNaN(parsed.getTime()) ? new Date() : parsed, { addSuffix: true })
}

export default function ModerationPage() {
  const audit = useAdminAudit()
  const [reports, setReports] = React.useState<any[]>([])
  const [flaggedUsers, setFlaggedUsers] = React.useState<any[]>([])
  const [flaggedContent, setFlaggedContent] = React.useState<any[]>([])
  const [communityMessages, setCommunityMessages] = React.useState<any[]>([])
  const [bannedWords, setBannedWords] = React.useState<string[]>([])
  const [loading, setLoading] = React.useState(true)
  const [moderationError, setModerationError] = React.useState<string | null>(null)
  const [filter, setFilter] = React.useState<'all' | 'pending' | 'resolved'>('pending')
  const [activeTab, setActiveTab] = React.useState<ModerationTab>('reports')
  const [searchTerm, setSearchTerm] = React.useState('')
  const [selectedReports, setSelectedReports] = React.useState<Set<string>>(new Set())
  const [bulkAction, setBulkAction] = React.useState<'approve' | 'reject' | 'delete' | null>(null)
  const [newBannedWord, setNewBannedWord] = React.useState('')
  const [communityFilter, setCommunityFilter] = React.useState<'all' | 'pending'>('pending')

  // Fetch reports
  React.useEffect(() => {
    const unsubscribe = onSnapshot(
      query(collection(db, 'communityReports'), orderBy('createdAt', 'desc')),
      (snapshot) => {
        const reportsData = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        }))
        setReports(reportsData)
      },
      (error) => {
        console.error('[v0] Error fetching reports:', error)
      }
    )
    return () => unsubscribe()
  }, [])

  // Fetch flagged users
  React.useEffect(() => {
    const unsubscribe = onSnapshot(
      query(collection(db, 'users'), where('flags', '>', 0)),
      (snapshot) => {
        const userData = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        }))
        setFlaggedUsers(userData)
        setLoading(false)
      },
      (error) => {
        console.error('[v0] Error fetching flagged users:', error)
        setLoading(false)
      }
    )
    return () => unsubscribe()
  }, [])

  const loadModerationExtras = React.useCallback(async () => {
    try {
      setModerationError(null)
      const json = await moderationFetch('/api/admin/moderation')
      if (!json.success) {
        setModerationError(json.error || 'Failed to load moderation data')
        return
      }
      setFlaggedContent(Array.isArray(json.posts) ? json.posts : [])
      setCommunityMessages(Array.isArray(json.messages) ? json.messages : [])
      setBannedWords(Array.isArray(json.bannedWords) ? json.bannedWords : [])
    } catch (error) {
      console.error('[v0] Error loading moderation extras:', error)
      setModerationError(error instanceof Error ? error.message : 'Failed to load moderation data')
    }
  }, [])

  React.useEffect(() => {
    const unsub = auth.onAuthStateChanged((user) => {
      if (user) loadModerationExtras()
    })
    return () => unsub()
  }, [loadModerationExtras])

  const handleApprove = async (reportId: string) => {
    try {
      await updateDoc(doc(db, 'communityReports', reportId), {
        status: 'approved',
        resolvedAt: new Date(),
        resolvedBy: 'admin'
      })
      audit({
        actionType: 'approve',
        action: `Approved community report: ${reportId}`,
        entityType: 'content',
        entityId: reportId,
        status: 'success',
      })
    } catch (error) {
      console.error('[v0] Error approving report:', error)
      alert('Failed to approve report')
    }
  }

  const handleReject = async (reportId: string) => {
    try {
      await updateDoc(doc(db, 'communityReports', reportId), {
        status: 'rejected',
        resolvedAt: new Date(),
        resolvedBy: 'admin'
      })
      audit({
        actionType: 'reject',
        action: `Rejected community report: ${reportId}`,
        entityType: 'content',
        entityId: reportId,
        status: 'success',
      })
    } catch (error) {
      console.error('[v0] Error rejecting report:', error)
      alert('Failed to reject report')
    }
  }

  const handleDeleteContent = async (content: { id: string; path?: string }) => {
    try {
      const json = await moderationFetch('/api/admin/moderation', {
        method: 'POST',
        body: JSON.stringify({ action: 'delete-post', path: content.path }),
      })
      if (!json.success) throw new Error(json.error || 'Delete failed')
      audit({
        actionType: 'delete',
        action: `Deleted flagged post: ${content.id}`,
        entityType: 'content',
        entityId: content.id,
        status: 'success',
      })
      await loadModerationExtras()
    } catch (error) {
      console.error('[v0] Error deleting content:', error)
      alert(error instanceof Error ? error.message : 'Failed to delete content')
    }
  }

  const handleBanUser = async (userId: string) => {
    try {
      await updateDoc(doc(db, 'users', userId), {
        active: false,
        bannedAt: new Date(),
        bannedReason: 'Community violation'
      })
      audit({
        actionType: 'update',
        action: `Banned user: ${userId}`,
        entityType: 'member',
        entityId: userId,
        status: 'success',
        details: 'Community violation',
      })
    } catch (error) {
      console.error('[v0] Error banning user:', error)
      alert('Failed to ban user')
    }
  }

  const handleBulkModeration = async () => {
    if (selectedReports.size === 0 || !bulkAction) return

    try {
      const batch = writeBatch(db)
      selectedReports.forEach((reportId) => {
        const reportRef = doc(db, 'communityReports', reportId)
        batch.update(reportRef, {
          status: bulkAction === 'approve' ? 'approved' : bulkAction === 'reject' ? 'rejected' : 'deleted',
          resolvedAt: new Date(),
          resolvedBy: 'admin_bulk'
        })
      })
      await batch.commit()
      audit({
        actionType: bulkAction === 'approve' ? 'approve' : bulkAction === 'reject' ? 'reject' : 'delete',
        action: `Bulk ${bulkAction} on ${selectedReports.size} community report(s)`,
        entityType: 'content',
        status: 'success',
        details: `Report IDs: ${Array.from(selectedReports).join(', ')}`,
      })
      setSelectedReports(new Set())
      setBulkAction(null)
    } catch (error) {
      console.error('[v0] Error bulk moderating:', error)
      alert('Bulk moderation failed')
    }
  }

  const toggleReportSelection = (reportId: string) => {
    const newSelected = new Set(selectedReports)
    if (newSelected.has(reportId)) {
      newSelected.delete(reportId)
    } else {
      newSelected.add(reportId)
    }
    setSelectedReports(newSelected)
  }

  const handleDeleteCommunityMessage = async (message: { id: string; path?: string }) => {
    try {
      const json = await moderationFetch('/api/admin/moderation', {
        method: 'POST',
        body: JSON.stringify({
          action: 'reject-message',
          path: message.path,
          messageId: message.id,
        }),
      })
      if (!json.success) throw new Error(json.error || 'Delete failed')
      audit({
        actionType: 'delete',
        action: `Deleted community message: ${message.id}`,
        entityType: 'content',
        entityId: message.id,
        status: 'success',
      })
      await loadModerationExtras()
    } catch (error) {
      console.error('[v0] Error deleting community message:', error)
      alert(error instanceof Error ? error.message : 'Failed to delete message')
    }
  }

  const handleApproveCommunityMessage = async (message: { id: string; path?: string }) => {
    try {
      const json = await moderationFetch('/api/admin/moderation', {
        method: 'POST',
        body: JSON.stringify({
          action: 'approve-message',
          path: message.path,
          messageId: message.id,
        }),
      })
      if (!json.success) throw new Error(json.error || 'Approve failed')
      audit({
        actionType: 'approve',
        action: `Approved community message: ${message.id}`,
        entityType: 'content',
        entityId: message.id,
        status: 'success',
      })
      await loadModerationExtras()
    } catch (error) {
      console.error('[v0] Error approving community message:', error)
      alert(error instanceof Error ? error.message : 'Failed to approve message')
    }
  }

  const handleAddBannedWord = async () => {
    if (!newBannedWord.trim()) return

    try {
      const word = newBannedWord.toLowerCase().trim()
      const updatedWords = [...bannedWords, word]
      const json = await moderationFetch('/api/admin/moderation', {
        method: 'POST',
        body: JSON.stringify({ action: 'set-banned-words', bannedWords: updatedWords }),
      })
      if (!json.success) throw new Error(json.error || 'Failed to save banned word')
      audit({
        actionType: 'update',
        action: `Added banned word: ${word}`,
        entityType: 'settings',
        status: 'success',
      })
      setBannedWords(Array.isArray(json.bannedWords) ? json.bannedWords : updatedWords)
      setNewBannedWord('')
    } catch (error) {
      console.error('[v0] Error adding banned word:', error)
      alert(error instanceof Error ? error.message : 'Failed to add banned word')
    }
  }

  const handleRemoveBannedWord = async (wordToRemove: string) => {
    try {
      const updatedWords = bannedWords.filter(w => w !== wordToRemove)
      const json = await moderationFetch('/api/admin/moderation', {
        method: 'POST',
        body: JSON.stringify({ action: 'set-banned-words', bannedWords: updatedWords }),
      })
      if (!json.success) throw new Error(json.error || 'Failed to remove banned word')
      audit({
        actionType: 'update',
        action: `Removed banned word: ${wordToRemove}`,
        entityType: 'settings',
        status: 'success',
      })
      setBannedWords(Array.isArray(json.bannedWords) ? json.bannedWords : updatedWords)
    } catch (error) {
      console.error('[v0] Error removing banned word:', error)
      alert(error instanceof Error ? error.message : 'Failed to remove banned word')
    }
  }

  const filteredReports = reports.filter(r => {
    const matchesFilter = filter === 'all' ? true : filter === 'pending' ? r.status === 'pending' : r.status !== 'pending'
    const matchesSearch = searchTerm === '' || 
      r.reason?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.description?.toLowerCase().includes(searchTerm.toLowerCase())
    return matchesFilter && matchesSearch
  })

  const stats = {
    totalReports: reports.length,
    pendingReports: reports.filter(r => r.status === 'pending').length,
    approvedReports: reports.filter(r => r.status === 'approved').length,
    rejectedReports: reports.filter(r => r.status === 'rejected').length,
    flaggedUsers: flaggedUsers.length,
    flaggedContent: flaggedContent.length,
    flaggedMessages: communityMessages.filter(m => m.moderationStatus === 'pending').length,
    totalBannedWords: bannedWords.length
  }

  return (
    <AdminPageLayout title="Moderation" subtitle="Review and manage community reports">
      <div className="space-y-8">
        {moderationError ? (
          <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{moderationError}</p>
        ) : null}
        {/* Stats Grid */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
          <Card className="p-4 border border-neutral-200">
            <p className="text-xs text-neutral-600 uppercase tracking-wide">Total Reports</p>
            <p className="text-2xl font-bold text-neutral-900 mt-1">{stats.totalReports}</p>
          </Card>
          <Card className="p-4 border border-neutral-200">
            <p className="text-xs text-neutral-600 uppercase tracking-wide">Pending</p>
            <p className="text-2xl font-bold text-amber-600 mt-1">{stats.pendingReports}</p>
          </Card>
          <Card className="p-4 border border-neutral-200">
            <p className="text-xs text-neutral-600 uppercase tracking-wide">Approved</p>
            <p className="text-2xl font-bold text-green-600 mt-1">{stats.approvedReports}</p>
          </Card>
          <Card className="p-4 border border-neutral-200">
            <p className="text-xs text-neutral-600 uppercase tracking-wide">Rejected</p>
            <p className="text-2xl font-bold text-red-600 mt-1">{stats.rejectedReports}</p>
          </Card>
          <Card className="p-4 border border-neutral-200">
            <p className="text-xs text-neutral-600 uppercase tracking-wide">Flagged Users</p>
            <p className="text-2xl font-bold text-orange-600 mt-1">{stats.flaggedUsers}</p>
          </Card>
          <Card className="p-4 border border-neutral-200">
            <p className="text-xs text-neutral-600 uppercase tracking-wide">Flagged Content</p>
            <p className="text-2xl font-bold text-purple-600 mt-1">{stats.flaggedContent}</p>
          </Card>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 flex-wrap overflow-x-auto">
          {(['reports', 'users', 'content', 'community-messages', 'banned-words'] as const).map(tab => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={activeTab === tab ? FILTER_PILL_ACTIVE : FILTER_PILL_INACTIVE}
            >
              {tab === 'reports' && `Reports (${stats.pendingReports})`}
              {tab === 'users' && `Flagged Users (${stats.flaggedUsers})`}
              {tab === 'content' && `Flagged Content (${stats.flaggedContent})`}
              {tab === 'community-messages' && `Community Messages (${stats.flaggedMessages})`}
              {tab === 'banned-words' && `Banned Words (${stats.totalBannedWords})`}
            </button>
          ))}
        </div>

        {/* Reports Tab */}
        {activeTab === 'reports' && (
          <div className="space-y-4">
            {/* Filters & Search */}
            <div className="flex gap-2 flex-wrap items-center">
              {['all', 'pending', 'resolved'].map(f => (
                <button
                  key={f}
                  onClick={() => setFilter(f as any)}
                  className={filter === f ? FILTER_PILL_ACTIVE : FILTER_PILL_INACTIVE}
                >
                  {f === 'all' ? 'All' : f === 'pending' ? 'Pending' : 'Resolved'}
                </button>
              ))}
              <input
                type="text"
                placeholder="Search reports..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 border border-neutral-300 rounded-lg text-sm"
              />
            </div>

            {/* Bulk Actions */}
            {selectedReports.size > 0 && (
              <Card className="p-4 border-2 border-blue-200 bg-blue-50">
                <div className="flex items-center justify-between gap-4">
                  <span className="font-medium text-neutral-900">{selectedReports.size} reports selected</span>
                  <div className="flex gap-2">
                    <select
                      value={bulkAction || ''}
                      onChange={(e) => setBulkAction(e.target.value as any)}
                      className="px-3 py-2 border border-neutral-300 rounded-lg text-sm"
                    >
                      <option value="">Choose action...</option>
                      <option value="approve">Approve All</option>
                      <option value="reject">Reject All</option>
                    </select>
                    <button
                      onClick={handleBulkModeration}
                      disabled={!bulkAction}
                      className={`${BUTTON_PRIMARY} text-sm`}
                    >
                      Apply
                    </button>
                    <button
                      onClick={() => setSelectedReports(new Set())}
                      className={`${FILTER_PILL_INACTIVE} text-sm`}
                    >
                      Clear
                    </button>
                  </div>
                </div>
              </Card>
            )}

            {/* Reports List */}
            <div className="space-y-3">
              {loading ? (
                <Card className="p-8 border border-neutral-200 text-center text-neutral-600">Loading...</Card>
              ) : filteredReports.length === 0 ? (
                <Card className="p-8 border border-neutral-200 text-center text-neutral-600">No reports found</Card>
              ) : (
                filteredReports.map(report => (
                  <Card key={report.id} className="p-4 border border-neutral-200">
                    <div className="flex items-start gap-4">
                      <input
                        type="checkbox"
                        checked={selectedReports.has(report.id)}
                        onChange={() => toggleReportSelection(report.id)}
                        className="mt-1"
                      />
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <Flag className="w-4 h-4 text-red-600" />
                          <span className="font-semibold text-neutral-900">{report.reason}</span>
                          <span className={`text-xs px-2 py-1 rounded font-medium ${
                            report.status === 'pending' ? 'bg-amber-100 text-amber-800' :
                            report.status === 'approved' ? 'bg-green-100 text-green-800' :
                            'bg-red-100 text-red-800'
                          }`}>
                            {report.status}
                          </span>
                        </div>
                        <p className="text-sm text-neutral-600 mb-1">{report.description}</p>
                        <div className="flex gap-4 text-xs text-neutral-500">
                          <span>Reported by: {report.reportedBy}</span>
                          <span>{formatDistanceToNow(report.createdAt?.toDate?.() || new Date(), { addSuffix: true })}</span>
                        </div>
                      </div>
                      {report.status === 'pending' && (
                        <div className="flex gap-2 flex-shrink-0">
                          <button
                            onClick={() => handleApprove(report.id)}
                            className={`${BUTTON_PRIMARY} text-sm flex items-center gap-1`}
                          >
                            <CheckCircle className="w-4 h-4" />
                            Approve
                          </button>
                          <button
                            onClick={() => handleReject(report.id)}
                            className={`${BUTTON_DANGER} text-sm flex items-center gap-1`}
                          >
                            <XCircle className="w-4 h-4" />
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  </Card>
                ))
              )}
            </div>
          </div>
        )}

        {/* Users Tab */}
        {activeTab === 'users' && (
          <div className="space-y-3">
            {flaggedUsers.length === 0 ? (
              <Card className="p-8 border border-neutral-200 text-center text-neutral-600">No flagged users</Card>
            ) : (
              flaggedUsers.map(user => (
                <Card key={user.id} className="p-4 border border-neutral-200">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <AdminUserCell user={user} />
                      <p className="text-sm text-neutral-600 mt-1 break-all">{user.email || 'Not provided'}</p>
                      <p className="text-sm text-neutral-600">
                        Phone: {formatUserPhoneDisplay(user)}
                      </p>
                      <p className="text-xs text-neutral-500 mt-2">Flags: {user.flags || 0}</p>
                    </div>
                    <button
                      onClick={() => handleBanUser(user.id)}
                      className="px-3 py-2 bg-red-100 text-red-700 rounded-lg text-sm font-medium hover:bg-red-200 transition flex items-center gap-1"
                    >
                      <Ban className="w-4 h-4" />
                      Ban User
                    </button>
                  </div>
                </Card>
              ))
            )}
          </div>
        )}

        {/* Content Tab */}
        {activeTab === 'content' && (
          <div className="space-y-3">
            {flaggedContent.length === 0 ? (
              <Card className="p-8 border border-neutral-200 text-center text-neutral-600">No flagged content</Card>
            ) : (
              flaggedContent.map(content => (
                <Card key={content.path || content.id} className="p-4 border border-neutral-200">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-2">
                        <MessageSquare className="w-4 h-4 text-neutral-600" />
                        <h4 className="font-semibold text-neutral-900 line-clamp-2">{content.text}</h4>
                      </div>
                      <p className="text-xs text-neutral-500">
                        By: {content.authorName} • {relativeTime(content.createdAt)}
                      </p>
                    </div>
                    <button
                      onClick={() => handleDeleteContent(content)}
                      className="px-3 py-2 bg-red-100 text-red-700 rounded-lg text-sm font-medium hover:bg-red-200 transition flex items-center gap-1"
                    >
                      <Trash2 className="w-4 h-4" />
                      Delete
                    </button>
                  </div>
                </Card>
              ))
            )}
          </div>
        )}

        {/* Community Messages Tab */}
        {activeTab === 'community-messages' && (
          <div className="space-y-4">
            <div className="flex gap-2 flex-wrap items-center">
              {['pending', 'all'].map(f => (
                <button
                  key={f}
                  onClick={() => setCommunityFilter(f as any)}
                  className={communityFilter === f ? FILTER_PILL_ACTIVE : FILTER_PILL_INACTIVE}
                >
                  {f === 'pending' ? 'Pending' : 'All'}
                </button>
              ))}
            </div>

            {communityMessages.length === 0 ? (
              <Card className="p-8 border border-neutral-200 text-center text-neutral-600">No flagged community messages</Card>
            ) : (
              <div className="space-y-3">
                {(communityFilter === 'all' ? communityMessages : communityMessages.filter(m => m.moderationStatus === 'pending')).map(message => (
                  <Card key={message.path || message.id} className="p-4 border border-neutral-200">
                    <div className="flex items-start gap-4">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2">
                          <Flag className="w-4 h-4 text-red-600" />
                          <span className="font-semibold text-neutral-900">{String(message.content || '').slice(0, 100)}</span>
                          <span className={`text-xs px-2 py-1 rounded font-medium ${
                            message.moderationStatus === 'pending' ? 'bg-amber-100 text-amber-800' :
                            message.moderationStatus === 'approved' ? 'bg-green-100 text-green-800' :
                            'bg-red-100 text-red-800'
                          }`}>
                            {message.moderationStatus}
                          </span>
                        </div>
                        <p className="text-sm text-neutral-600 mb-2">{message.content}</p>
                        <div className="flex gap-4 text-xs text-neutral-500">
                          <span>By: {message.authorName}</span>
                          <span>Community: {message.communityId || '—'}</span>
                          <span>{relativeTime(message.createdAt)}</span>
                        </div>
                      </div>
                      {message.moderationStatus === 'pending' && (
                        <div className="flex gap-2 flex-shrink-0">
                          <button
                            onClick={() => handleApproveCommunityMessage(message)}
                            className={`${BUTTON_PRIMARY} text-sm flex items-center gap-1`}
                          >
                            <CheckCircle className="w-4 h-4" />
                            Approve
                          </button>
                          <button
                            onClick={() => handleDeleteCommunityMessage(message)}
                            className={`${BUTTON_DANGER} text-sm flex items-center gap-1`}
                          >
                            <Trash2 className="w-4 h-4" />
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Banned Words Tab */}
        {activeTab === 'banned-words' && (
          <div className="space-y-4">
            <Card className="p-6 border border-neutral-200">
              <h3 className="text-lg font-semibold mb-4">Add Banned Word</h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Enter word to ban..."
                  value={newBannedWord}
                  onChange={(e) => setNewBannedWord(e.target.value)}
                  onKeyPress={(e) => e.key === 'Enter' && handleAddBannedWord()}
                  className="flex-1 px-3 py-2 border border-neutral-300 rounded-lg text-sm"
                />
                <button
                  onClick={handleAddBannedWord}
                  className="px-4 py-2 bg-neutral-900 text-white rounded-lg text-sm font-medium hover:bg-neutral-800 transition"
                >
                  Add Word
                </button>
              </div>
            </Card>

            <div className="space-y-2">
              <h3 className="font-semibold text-neutral-900">Current Banned Words ({bannedWords.length})</h3>
              {bannedWords.length === 0 ? (
                <Card className="p-4 border border-neutral-200 text-center text-neutral-600">No banned words configured</Card>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {bannedWords.map(word => (
                    <div
                      key={word}
                      className="flex items-center gap-2 bg-red-100 text-red-700 px-3 py-2 rounded-lg text-sm"
                    >
                      <span className="font-medium">{word}</span>
                      <button
                        onClick={() => handleRemoveBannedWord(word)}
                        className="ml-1 hover:text-red-900 font-bold"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </AdminPageLayout>
  )
}
