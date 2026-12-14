import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'

// Full window width. The Dashboard caps its own content at 1440px.
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <div style={{ width: '100%' }}>
      <App />
    </div>
  </React.StrictMode>,
)
