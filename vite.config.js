import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'
import {targets} from './environments.js'

export default defineConfig(({mode}) => {
  const environment = mode === 'qa' ? 'qa' : 'dev'
  const local = {host:'127.0.0.1',port:targets[environment].ui,strictPort:true,cors:false}
  return {plugins:[react()],server:local,preview:local,
    define:{'import.meta.env.APP_TARGET':JSON.stringify(environment)}}
})
