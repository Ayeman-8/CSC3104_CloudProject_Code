import React, { useEffect, useState } from 'react';
import InfoModal from '../components/InfoModal';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';

interface Application {
  id: number;
  user_id: number;
  name: string;
  email: string;
  status: string;
  interview_link: string;
}

export default function Admin() {
  const [apps, setApps] = useState<Application[]>([]);
  const navigate = useNavigate();
  const [infoModal, setInfoModal] = useState<{ title?: string; message?: string } | null>(null);

  useEffect(() => {
    (async () => {
      setApps(await api('/auth/applications'));
    })();
  }, []);

  const act = async (id: number, type: 'approve' | 'deny') => {
    await api(`/auth/applications/${id}/${type}`, {
      method: 'POST',
      body: JSON.stringify({})
    });
    setApps(await api('/auth/applications'));
  };

  const startInterview = async (userId: number, applicationId: number) => {
    try {
      // Create an interview session
      const sessionData = await api('/sessions/interview', {
        method: 'POST',
        body: JSON.stringify({
          senior_id: userId
        })
      });

      // Navigate to lobby page
      navigate(`/lobby/${sessionData.id}`);
    } catch (error) {
      console.error('Failed to start interview:', error);
      setInfoModal({ title: 'Interview failed', message: 'Failed to start interview session' });
    }
  };

  return (
    <div className='card'>
      <h3>Applications</h3>
      {apps.map(a => (
        <div 
          key={a.id} 
          style={{
            borderTop: '1px solid #2b3a63',
            paddingTop: 8,
            marginTop: 8
          }}
        >
          <div>
            <b>{a.name || a.email}</b> — status: {a.status}
          </div>
          <div style={{ marginTop: '8px' }}>
            <button 
              className='btn' 
              onClick={() => startInterview(a.user_id, a.id)}
              style={{ marginRight: '8px' }}
            >
              Start Interview
            </button>
            <button 
              className='btn' 
              onClick={() => act(a.id, 'approve')}
              disabled={a.status === 'approved'}
              style={{ marginRight: '8px' }}
            >
              {a.status === 'approved' ? '✓ Approved' : 'Approve'}
            </button>
            <button 
              className='btn' 
              onClick={() => act(a.id, 'deny')}
              disabled={a.status === 'denied'}
            >
              {a.status === 'denied' ? '✗ Denied' : 'Deny'}
            </button>
          </div>
        </div>
      ))}
      {infoModal && (
        <InfoModal visible={true} title={infoModal.title} message={infoModal.message} okLabel={'OK'} onOk={() => setInfoModal(null)} />
      )}
    </div>
  );
}