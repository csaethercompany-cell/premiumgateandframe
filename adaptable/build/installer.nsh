; Extra Start menu shortcuts for trying Adaptable on one computer before going online.
!macro customInstall
  CreateShortCut "$SMPROGRAMS\Liquid Cloud (test).lnk" "$INSTDIR\Liquid.exe" "--cloud" "$INSTDIR\Liquid.exe" 0
  CreateShortCut "$SMPROGRAMS\Liquid - second branch (test).lnk" "$INSTDIR\Liquid.exe" "--profile=Branch2" "$INSTDIR\Liquid.exe" 0
!macroend
!macro customUnInstall
  Delete "$SMPROGRAMS\Liquid Cloud (test).lnk"
  Delete "$SMPROGRAMS\Liquid - second branch (test).lnk"
!macroend
