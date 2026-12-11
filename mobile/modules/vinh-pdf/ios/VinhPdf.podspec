Pod::Spec.new do |s|
  s.name = 'VinhPdf'
  s.version = '1.0.0'
  s.summary = 'In-app PDFKit viewer for VinhUniGPT'
  s.description = s.summary
  s.license = { :type => 'MIT' }
  s.author = { 'VinhUniGPT' => 'vinhunigpt' }
  s.homepage = 'https://vinhuni.edu.vn'
  s.platform = :ios, '16.4'
  s.source = { :path => '.' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'PDFKit'
  s.source_files = '**/*.swift'
end
