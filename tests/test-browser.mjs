import {access} from 'node:fs/promises'
import {constants} from 'node:fs'
import {chromium} from '@playwright/test'

export async function launchTestBrowser(){
  if(process.env.BROWSER_EXECUTABLE_PATH)return chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE_PATH})
  if(process.env.BROWSER_CHANNEL)return chromium.launch({channel:process.env.BROWSER_CHANNEL})
  try{return await chromium.launch()}catch(error){
    if(process.platform!=='linux'||!error.message.includes("Executable doesn't exist"))throw error
    for(const path of ['/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome']){
      try{await access(path,constants.X_OK)}catch{continue}
      return chromium.launch({executablePath:path})
    }
    throw error
  }
}
